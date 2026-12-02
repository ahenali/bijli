import { describe, expect, it } from "vitest";
import {
  computeBill,
  meterProjection,
  netUnits,
  slabEnergy,
  withUnits,
  type BillInputs,
} from "./calc";
import { todayISO } from "./dates";

const NO_NET = {
  importOff: 0,
  importPeak: 0,
  exportOff: 0,
  exportPeak: 0,
  offRate: 0,
  peakRate: 0,
};

const base: BillInputs = {
  mode: "flat",
  consumer: "regular",
  wholeAtSlab: true,
  units: 250,
  rate: 38,
  fpa: 0,
  gst: 18,
  duty: 1.5,
  load: 2,
  fixedPerKw: 275,
  other: 35,
  surcharge: 0,
  qta: 0,
  incomeTax: 0,
  split: 1,
  net: NO_NET,
  arrears: 0,
};

/* ---------------------------------------------------------------------------------------------
 * Real bills. Numbers below are copied from the printed FESCO bills (net-metering, 5 kW, A-1b(03)T).
 * ------------------------------------------------------------------------------------------- */

/** FEB 26: fully itemised, so every line can be checked. */
const FEB26 = {
  // [previous, present] for each register, straight from the METER block
  readings: {
    impOff: [4242, 4975],
    impPeak: [2208, 2465],
    expOff: [10326, 10699],
    expPeak: [2, 2],
  },
  inputs: {
    ...base,
    mode: "net",
    load: 5,
    fixedPerKw: 200, // printed fixed charge Rs 1000 / 5 kW
    other: 0,
    surcharge: 3.23, // printed F.C. surcharge 1992.91 / 617 units
    qta: 0.3298, // printed QTA 203.49 / 617 units
    incomeTax: 2675,
    arrears: -39705, // printed "39705 CR"
    net: {
      importOff: 733,
      importPeak: 257,
      exportOff: 373,
      exportPeak: 0,
      offRate: 40.53,
      peakRate: 46.85,
    },
  } satisfies BillInputs,
  printed: {
    units: 617,
    energy: 26631.25,
    fcs: 1992.91,
    qta: 203.49,
    fixed: 1000,
    duty: 402.52,
    gst: 5441,
    current: 38346,
    payable: -1359,
  },
};

/** JUL 26: the photo prints meter registers, totals and the credit settlement, but not the line items. */
const JUL26 = {
  readings: {
    impOff: [5965, 6440],
    impPeak: [2717, 2869],
    expOff: [13375, 13757],
    expPeak: [4, 4],
  },
  printed: { netOff: 93, netPeak: 152, current: 16892, arrears: -19678, payable: -2786 },
};

const delta = ([a, b]: number[]) => (b ?? 0) - (a ?? 0);

describe("FESCO Feb 26 bill (net metering)", () => {
  const { printed, inputs, readings } = FEB26;
  const r = computeBill(inputs);

  it("meter registers subtract to the printed units", () => {
    expect([
      delta(readings.impOff),
      delta(readings.impPeak),
      delta(readings.expOff),
      delta(readings.expPeak),
    ]).toEqual([733, 257, 373, 0]);
  });

  it("nets import against export per band", () => {
    expect(netUnits(inputs.net)).toMatchObject({ netOff: 360, netPeak: 257, units: 617 });
    expect(r.units).toBe(printed.units);
  });

  it("energy: 360 x 40.53 + 257 x 46.85", () => {
    expect(r.energy).toBeCloseTo(printed.energy, 2);
  });

  it("F.C. surcharge, QTA and fixed charge match the printed lines", () => {
    expect(r.surcharge).toBeCloseTo(printed.fcs, 2);
    expect(r.qta).toBeCloseTo(printed.qta, 1);
    expect(r.fixed).toBe(printed.fixed);
  });

  it("electricity duty is 1.5% of energy + QTA, to the paisa", () => {
    expect(r.duty).toBeCloseTo(printed.duty, 1);
  });

  it("GST lands on the printed whole-rupee figure", () => {
    expect(r.gst).toBe(printed.gst);
  });

  it("current bill is exactly the printed Rs 38,346", () => {
    expect(r.total).toBe(printed.current);
  });

  it("credit of Rs 39,705 leaves Rs 1,359 CR: nothing to pay", () => {
    expect(r.payable).toBe(printed.payable);
    expect(r.credit).toBe(true);
    expect(r.lateFee).toBe(0);
  });
});

describe("FESCO Jul 26 bill (net metering)", () => {
  const { readings, printed } = JUL26;

  it("meter registers subtract to the printed units", () => {
    expect([
      delta(readings.impOff),
      delta(readings.impPeak),
      delta(readings.expOff),
      delta(readings.expPeak),
    ]).toEqual([475, 152, 382, 0]);
  });

  it("nets to 93 off-peak + 152 peak = 245 billable units", () => {
    const n = netUnits({
      importOff: 475,
      importPeak: 152,
      exportOff: 382,
      exportPeak: 0,
      offRate: 0,
      peakRate: 0,
    });
    expect(n).toMatchObject({ netOff: printed.netOff, netPeak: printed.netPeak, units: 245 });
  });

  it("printed settlement: Rs 16,892 bill against Rs 19,678 credit = Rs 2,786 CR", () => {
    expect(printed.current + printed.arrears).toBe(printed.payable);
    const r = computeBill({
      ...FEB26.inputs,
      net: {
        importOff: 475,
        importPeak: 152,
        exportOff: 382,
        exportPeak: 0,
        offRate: 40.53,
        peakRate: 46.85,
      },
      arrears: printed.arrears,
      incomeTax: 0,
    });
    expect(r.credit).toBe(true);
    expect(r.payable).toBe(r.total + printed.arrears);
  });

  it("with Feb tariffs the estimate is within 12% of the printed bill (July rates/FPA aren't on the photo)", () => {
    const r = computeBill({
      ...FEB26.inputs,
      net: {
        importOff: 475,
        importPeak: 152,
        exportOff: 382,
        exportPeak: 0,
        offRate: 40.53,
        peakRate: 46.85,
      },
      incomeTax: 0,
      arrears: 0,
    });
    expect(Math.abs(r.total - printed.current) / printed.current).toBeLessThan(0.12);
  });
});

describe("net metering edge cases", () => {
  const net = (o: Partial<BillInputs["net"]>) => ({
    ...FEB26.inputs,
    arrears: 0,
    incomeTax: 0,
    net: { ...FEB26.inputs.net, ...o },
  });

  it("export above import bills zero energy and reports the surplus", () => {
    const r = computeBill(net({ importOff: 100, exportOff: 340, importPeak: 0 }));
    expect(r.netOff).toBe(0);
    expect(r.energy).toBe(0);
    expect(r.surplusOff).toBe(240);
    expect(r.units).toBe(0);
    expect(r.perUnit).toBe(0);
  });

  it("peak export only offsets peak import, never off-peak", () => {
    expect(
      netUnits({
        ...FEB26.inputs.net,
        importOff: 100,
        importPeak: 50,
        exportOff: 0,
        exportPeak: 80,
      }),
    ).toMatchObject({
      netOff: 100,
      netPeak: 0,
      surplusPeak: 30,
    });
  });

  it("ignores the plain units field in net mode", () => {
    const a = computeBill({ ...net({}), units: 5 });
    const b = computeBill({ ...net({}), units: 9999 });
    expect(a.total).toBe(b.total);
  });
});

describe("balance and late fee", () => {
  it("unpaid arrears add to what is due", () => {
    const r = computeBill({ ...base, arrears: 1000 });
    expect(r.payable).toBe(r.total + 1000);
    expect(r.credit).toBe(false);
  });
  it("late fee is 10% of net electricity charges, not of the amount payable", () => {
    // Real FESCO bill: energy 2176.68 + fixed 825 + F.C. surcharge 313.31 + QTA 50.38 = 3365.37 -> Rs 337.
    const r = computeBill({
      ...base,
      units: 97,
      rate: 22.44,
      load: 3,
      fixedPerKw: 275,
      other: 0,
      surcharge: 313.31 / 97,
      qta: 50.38 / 97,
      arrears: 6263,
    });
    expect(r.lateFee).toBe(337);
    expect(
      computeBill({
        ...base,
        units: 97,
        rate: 22.44,
        load: 3,
        fixedPerKw: 275,
        other: 0,
        surcharge: 313.31 / 97,
        qta: 50.38 / 97,
        arrears: 0,
      }).lateFee,
    ).toBe(337);
  });
  it("credit smaller than the bill still leaves something to pay", () => {
    const r = computeBill({ ...base, arrears: -500 });
    expect(r.payable).toBe(r.total - 500);
    expect(r.credit).toBe(false);
    expect(r.payable).toBeGreaterThan(0);
  });
  it("credit larger than the bill is a credit and costs no late fee", () => {
    const r = computeBill({ ...base, arrears: -1e6 });
    expect(r.credit).toBe(true);
    expect(r.lateFee).toBe(0);
  });
  it("no arrears, zero payable is not shown as a credit", () => {
    expect(computeBill({ ...base, units: 0, load: 0, other: 0 }).credit).toBe(false);
  });
});

describe("flat and slab modes", () => {
  it("flat bill", () => {
    const r = computeBill(base);
    expect(r.energy).toBe(9500);
    expect(r.fixed).toBe(550);
    expect(r.duty).toBeCloseTo(142.5);
    expect(r.gst).toBe(Math.round((9500 + 142.5 + 550) * 0.18));
    expect(r.total).toBe(Math.round(9500 + 142.5 + 550 + r.gst + 35));
  });
  it("slab whole-at-rate vs incremental", () => {
    expect(slabEnergy(250, "regular", true)).toBeCloseTo(250 * 33.1);
    expect(slabEnergy(250, "regular", false)).toBeCloseTo(100 * 22.44 + 100 * 28.91 + 50 * 33.1);
  });
  it("slab boundaries", () => {
    expect(slabEnergy(100, "regular", true)).toBeCloseTo(100 * 22.44);
    expect(slabEnergy(101, "regular", true)).toBeCloseTo(101 * 28.91);
    expect(slabEnergy(701, "regular", true)).toBeCloseTo(701 * 47.69);
    expect(slabEnergy(5000, "regular", false)).toBeGreaterThan(slabEnergy(700, "regular", false));
  });
  it("protected is incremental and falls back above 200", () => {
    expect(slabEnergy(150, "protected", true)).toBeCloseTo(100 * 10.54 + 50 * 13.01);
    expect(slabEnergy(250, "protected", true)).toBeCloseTo(250 * 33.1);
    expect(slabEnergy(200, "protected", true)).toBeCloseTo(100 * 10.54 + 100 * 13.01);
  });
  it("fractional units price proportionally", () => {
    expect(slabEnergy(0.5, "regular", false)).toBeCloseTo(0.5 * 22.44);
  });
  it("zero units", () => {
    const r = computeBill({ ...base, units: 0 });
    expect(r.perUnit).toBe(0);
    expect(r.effectiveRate).toBe(0);
  });
  it("splits the bill between people, never below 1", () => {
    const one = computeBill(base).total;
    expect(computeBill({ ...base, split: 4 }).each).toBeCloseTo(one / 4);
    expect(computeBill({ ...base, split: 0 }).each).toBeCloseTo(one);
  });
});

describe("withUnits", () => {
  it("passes flat/slab inputs through with new units", () => {
    expect(withUnits(base, 400)).toEqual({ ...base, units: 400 });
  });
  it("net mode re-prices at the blended net rate", () => {
    const f = withUnits(FEB26.inputs, 100);
    const blended = 26631.25 / 617;
    expect(f.mode).toBe("flat");
    expect(f.rate).toBeCloseTo(blended, 4);
    expect(computeBill(f).energy).toBeCloseTo(100 * blended, 2);
  });
  it("net mode with no units falls back to the average of both rates", () => {
    const f = withUnits(
      { ...FEB26.inputs, net: { ...FEB26.inputs.net, importOff: 0, importPeak: 0, exportOff: 0 } },
      50,
    );
    expect(f.rate).toBeCloseTo((40.53 + 46.85) / 2, 4);
  });
});

describe("meter projection", () => {
  it("errors", () => {
    expect(meterProjection("100", "90", "2026-01-01", "2026-01-10").ok).toBe(false);
    expect(meterProjection("100", "190", "2026-01-10", "2026-01-01").ok).toBe(false);
    const same = meterProjection("100", "190", "2026-01-01", "2026-01-01");
    expect(!same.ok && same.errors.date).toBeTruthy();
  });
  it("empty and junk input is 'empty', not an error", () => {
    const r = meterProjection("", "", "", "");
    expect(!r.ok && r.empty).toBe(true);
    const j = meterProjection(".", "5", "2026-01-01", "2026-01-05");
    expect(!j.ok && j.empty).toBe(true);
    const badDate = meterProjection("100", "190", "2026-01-01", "garbage");
    expect(!badDate.ok && badDate.empty).toBe(true);
  });
  it("projects 30 days", () => {
    const r = meterProjection("100", "190", "2026-01-01", "2026-01-10");
    expect(r.ok && r.projected).toBe(300);
    expect(r.ok && r.days).toBe(9);
  });
  it("same reading is zero use, not an error", () => {
    const r = meterProjection("100", "100", "2026-01-01", "2026-01-10");
    expect(r.ok && r.used).toBe(0);
  });
});

describe("todayISO", () => {
  it("uses the local calendar day, not UTC", () => {
    // 01:30 local on 5 Mar: toISOString() would say 4 Mar in any UTC+ zone.
    expect(todayISO(new Date(2026, 2, 5, 1, 30))).toBe("2026-03-05");
    expect(todayISO(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
  });
});
