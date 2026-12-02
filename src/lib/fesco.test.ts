import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi, afterEach } from "vitest";
import example from "../test/fixtures/example-bill.json";
import { computeBill, num } from "./calc";
import {
  BillError,
  dueState,
  fetchBill,
  fetchBillWithDocument,
  normalizeBill,
  parseAmount,
  parseBillDate,
  daysBetween,
  shareText,
  summarize,
  toCalculatorFromView,
  usageVsAverage,
  vsLastMonth,
  type RawBill,
} from "./fesco";

const raw = () => structuredClone(example.bills[0]) as unknown as RawBill;
const view = () => normalizeBill(raw(), { fetchedAt: "2026-11-25T12:00:00Z" });

describe("parseAmount", () => {
  it.each([
    ["10,774", 10774],
    ["6263/1", 6263],
    ["39705 CR", -39705],
    ["-2786", -2786],
    ["\u22122786", -2786],
    ["1359 CR", -1359],
    ["0", 0],
    [42, 42],
    ["12.5", 12.5],
  ])("%j -> %j", (input, out) => expect(parseAmount(input)).toBe(out));

  it.each([[""], ["n/a"], [null], [undefined], [NaN]])("%j -> null", (input) =>
    expect(parseAmount(input)).toBeNull(),
  );

  it("rejects values that overflow to Infinity instead of printing them", () => {
    expect(parseAmount("9".repeat(400))).toBeNull();
    expect(parseAmount({ amount: Infinity, amount_text: null })).toBeNull();
  });

  it("reads {amount_text} objects, and the CR suffix wins over a positive amount", () => {
    expect(parseAmount({ amount: null, amount_text: "6263/1" })).toBe(6263);
    expect(parseAmount({ amount: 39705, amount_text: "39705 CR" })).toBe(-39705);
    expect(parseAmount({ amount: 4011, amount_text: "4011" })).toBe(4011);
  });
});

describe("dates", () => {
  it("parses printed formats", () => {
    expect(parseBillDate("03 DEC 26")).toBe("2026-12-03");
    expect(parseBillDate("Till 07-DEC-26")).toBe("2026-12-07");
    expect(parseBillDate("9 Feb 2027")).toBe("2027-02-09");
    expect(parseBillDate("garbage")).toBeNull();
    expect(parseBillDate("")).toBeNull();
  });
  it("counts days, across month and year ends", () => {
    expect(daysBetween("2026-11-26", "2026-12-03")).toBe(7);
    expect(daysBetween("2026-12-31", "2027-01-02")).toBe(2);
    expect(daysBetween("2026-12-03", "2026-11-26")).toBe(-7);
  });
});

describe("normalizeBill on the API's example", () => {
  const v = view();

  it("reads identity and layout", () => {
    expect(v.consumerId).toBe("1130969654");
    expect(v.name).toBe("Sample Consumer");
    expect(v.tariff).toBe("Domestic · A-1A(01)");
    expect(v.loadKw).toBe(3);
    expect(v.meterNo).toBe("S-P 200564");
    expect(v.dueISO).toBe("2026-12-03");
  });

  it("parses the arrears that the API leaves as a string", () => {
    expect(v.money.arrears).toBe(6263);
  });

  it("current + FPA + arrears = the printed grand total (this is the confusing part of the paper bill)", () => {
    expect(v.money.current + v.money.fpa + v.money.arrears).toBe(v.money.total);
    expect(v.money.total).toBe(10605);
    expect(v.reconciles).toBe(true);
  });

  it("splits the bill into the five buckets and they add up to what was billed", () => {
    expect(v.parts.map((p) => p.key)).toEqual(["energy", "fixed", "adjust", "tax", "fpa"]);
    const byKey = Object.fromEntries(v.parts.map((p) => [p.key, p.amount]));
    expect(byKey["energy"]).toBeCloseTo(2176.68, 2);
    expect(byKey["fixed"]).toBe(825);
    expect(byKey["adjust"]).toBeCloseTo(313.31 + 50.38, 2);
    expect(byKey["tax"]).toBeCloseTo(33.41 + 612, 2);
    expect(byKey["fpa"]).toBe(331);
    const sum = v.parts.reduce((a, p) => a + p.amount, 0);
    expect(Math.abs(sum - (v.money.current + v.money.fpa))).toBeLessThan(1); // rounding only
  });

  it("subsidy arithmetic holds: gross - subsidy = net", () => {
    expect(v.money.grossElectricity! - v.money.subsidy).toBe(3366);
  });

  it("units, readings and rate lines", () => {
    expect(v.units).toMatchObject({ used: 97, previous: 75434, present: 75531 });
    expect(v.rateLines).toEqual([{ rate: 22.44, units: 97 }]); // the "275 X 3" line is the fixed charge, not an energy rate
  });

  it("late payment options", () => {
    expect(v.late).toEqual([
      { period: "Till 07 Dec 26", amount: 10774, surcharge: 169 },
      { period: "After 07 Dec 26", amount: 10942, surcharge: 337 },
    ]);
  });

  it("history: 12 months, status from bill vs payment", () => {
    expect(v.history).toHaveLength(12);
    const by = (m: string) => v.history.find((h) => h.month === m)!;
    expect(by("Nov 25").status).toBe("paid");
    expect(by("Jun 26").status).toBe("paid"); // overpaid
    expect(by("Oct 26").status).toBe("unpaid");
  });

  it("history never includes the bill month, so comparisons use all of it", () => {
    expect(v.history.at(-1)!.month).toBe("Oct 26");
    const vs = usageVsAverage(v)!;
    expect(vs.avg).toBeCloseTo(1726 / 12, 5); // mean of the 12 listed months
    expect(vs.pct).toBe(-33); // 97 vs 143.8
    expect(vsLastMonth(v)).toEqual({ month: "Oct 26", units: 97 - 117, bill: 4011 - 5791 });
  });
});

describe("the calculator hand-off reproduces the real bill", () => {
  it("prefill -> computeBill matches the printed Rs 4,011 (and FPA on top)", () => {
    const p = view().calculator!;
    expect(p).not.toBeNull();
    const n = (k: keyof typeof p) => num(p[k] as string);
    const r = computeBill({
      mode: "flat",
      consumer: "regular",
      wholeAtSlab: true,
      units: n("units"),
      rate: n("rate"),
      fpa: n("fpa"),
      gst: 18,
      duty: 1.5,
      load: n("load"),
      fixedPerKw: n("fixedPerKw"),
      other: n("other"),
      surcharge: n("surcharge"),
      qta: n("qta"),
      incomeTax: n("incomeTax"),
      split: 1,
      net: { importOff: 0, importPeak: 0, exportOff: 0, exportPeak: 0, offRate: 0, peakRate: 0 },
      arrears: 0,
    });
    // Without FPA the engine hits the printed current bill exactly.
    const noFpa = computeBill({
      ...{
        mode: "flat" as const,
        consumer: "regular" as const,
        wholeAtSlab: true,
        units: n("units"),
        rate: n("rate"),
        fpa: 0,
        gst: 18,
        duty: 1.5,
        load: n("load"),
        fixedPerKw: n("fixedPerKw"),
        other: 0,
        surcharge: n("surcharge"),
        qta: n("qta"),
        incomeTax: 0,
        split: 1,
        net: { importOff: 0, importPeak: 0, exportOff: 0, exportPeak: 0, offRate: 0, peakRate: 0 },
        arrears: 0,
      },
    });
    expect(noFpa.total).toBe(4011);
    expect(noFpa.lateFee).toBe(337); // matches the "after last date" surcharge on the bill
    // With FPA the engine is within Rs 2 of current + printed FPA (FESCO taxes FPA separately).
    expect(Math.abs(r.total - (4011 + 331))).toBeLessThanOrEqual(2);
  });

  it("carries income tax on FPA into the calculator hand-off", () => {
    const r = raw();
    r.charges_detail!.fpa!["itax"] = "148";
    expect(normalizeBill(r).calculator!.incomeTax).toBe("148");

    const printed = raw();
    delete printed.charges_detail!.fpa!["itax"];
    printed.charges_detail!.fpa!["it"] = "148";
    expect(normalizeBill(printed).calculator!.incomeTax).toBe("148");
  });

  it("is null when the bill has no itemised charges", () => {
    const r = raw();
    delete r.charges_detail;
    delete r.rate_calculation;
    expect(normalizeBill(r).calculator).toBeNull();
  });

  it("uses printed rate lines when detailed energy charges are missing", () => {
    const r = raw();
    delete r.charges_detail;
    expect(normalizeBill(r).calculator).toMatchObject({
      mode: "flat",
      units: "97",
      rate: "22.44",
      load: "3",
      fixedPerKw: "0",
      arrears: "6263",
    });
  });

  it("can rebuild a hand-off for an older saved bill with printed rates", () => {
    const saved = view();
    saved.calculator = null;
    expect(toCalculatorFromView(saved)).toMatchObject({
      mode: "flat",
      units: "97",
      rate: "22.44",
    });
  });
});

describe("credit bills (shaped like the user's Feb 26 net-metering bill)", () => {
  const credit = () => {
    const r = raw();
    r.charges_breakdown!["Current Bill"] = { amount: 38346, amount_text: "38346" };
    r.charges_breakdown!["Arrears"] = { amount: null, amount_text: "39705 CR" };
    r.charges_breakdown!["Total FPA"] = { amount: 0, amount_text: "0" };
    r.charges_breakdown!["Grand Total"] = { amount: null, amount_text: "1359 CR" };
    r.payable = { within_due_date: { amount: null, amount_text: "1359 CR" }, after_due_date: [] };
    return normalizeBill(r);
  };
  it("a CR arrears is a credit; the total is Rs 1,359 CR; nothing due", () => {
    const v = credit();
    expect(v.money.arrears).toBe(-39705);
    expect(v.money.total).toBe(-1359);
    expect(v.reconciles).toBe(true);
    expect(dueState(v, "2027-01-01").state).toBe("credit");
    expect(summarize(v, "2027-01-01").join(" ")).toMatch(
      /Nothing is due\. Rs 1,359 credit carries forward/,
    );
    expect(shareText(v)).toMatch(/Credit Rs 1,359, nothing to pay/);
  });
});

describe("dueState + summary", () => {
  const v = view();
  it.each([
    ["2026-11-25", "upcoming", 8],
    ["2026-11-30", "soon", 3],
    ["2026-12-03", "today", 0],
    ["2026-12-06", "overdue", -3],
  ])("on %s -> %s", (today, state, days) => {
    expect(dueState(v, today)).toEqual({ state, days });
  });

  it("writes plain sentences from the numbers", () => {
    const s = summarize(v, "2026-11-25").join(" ");
    expect(s).toContain("You used 97 units in Nov 26, 33% less than your usual.");
    expect(s).toContain("This month's bill comes to Rs 4,011.");
    expect(s).toContain(
      "Adding Rs 331 fuel adjustment and Rs 6,263 unpaid from earlier bills, the total to pay is Rs 10,605.",
    );
    expect(s).toContain("Pay by 03 Dec (8 days from now)");
    expect(summarize(v, "2026-12-06").join(" ")).toMatch(/was due on 03 Dec, 3 days ago/);
  });

  it("share text leaves out name and address", () => {
    const t = shareText(v);
    expect(t).toContain("Rs 10,605");
    expect(t).not.toMatch(/Sample Consumer|Sample Street/i);
  });
});

describe("gaps never crash", () => {
  it("an empty bill still normalises", () => {
    const v = normalizeBill({});
    expect(v.money.total).toBe(0);
    expect(v.parts).toEqual([]);
    expect(v.history).toEqual([]);
    expect(v.dueISO).toBeNull();
    expect(summarize(v, "2026-11-25").length).toBeGreaterThanOrEqual(0);
  });
  it("flags totals that don't add up instead of hiding it", () => {
    const r = raw();
    r.payable!.within_due_date = { amount: 99999, amount_text: "99999" };
    expect(normalizeBill(r).reconciles).toBe(false);
  });
});

describe("fetchBill", () => {
  afterEach(() => vi.unstubAllGlobals());

  const ccmsBill = readFileSync(resolve("src/test/fixtures/ccms-bill.json"), "utf8");

  const response = (body: string | Buffer, status = 200, type = "text/html") =>
    ({
      ok: status < 400,
      status,
      url: "",
      headers: { entries: () => Object.entries({ "content-type": type })[Symbol.iterator]() },
      text: async () => (typeof body === "string" ? body : body.toString("utf8")),
      arrayBuffer: async () => {
        const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      },
    }) as unknown as Response;

  const kind = async (p: Promise<unknown>) => (await p.catch((e: BillError) => e)) as BillError;
  const pending = (_u: string, init?: RequestInit) =>
    new Promise<Response>((_r, rej) =>
      init!.signal!.addEventListener("abort", () => rej(new DOMException("a", "AbortError"))),
    );

  it("uses the CCMS JSON route for a 14-digit reference", async () => {
    const f = vi.fn(async (url: string) => {
      if (String(url).includes("/ccms/api/details/bill")) {
        return response(ccmsBill, 200, "application/json");
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", f);
    const v = await fetchBill("16132280949405");
    expect(v.money.total).toBe(8406);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0]![0])).toBe("/ccms/api/details/bill?reference=16132280949405");
  });

  it("returns bill data without official PITC HTML by default", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/ccms/api/details/bill")) {
          return response(ccmsBill, 200, "application/json");
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );
    const result = await fetchBillWithDocument("16132280949405", { provider: "fesco" });
    expect(result.view.company).toBe("fesco");
    expect(result.billHtml).toBeNull();
  });

  it("rejects non-14-digit ids without a network call", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect((await kind(fetchBill("12ab"))).kind).toBe("invalid");
    expect((await kind(fetchBill("1130969654"))).kind).toBe("invalid");
    expect(f).not.toHaveBeenCalled();
  });

  it("maps CCMS not-found to notfound", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        response(
          JSON.stringify({ status: "error", message: "No bill record found." }),
          200,
          "application/json",
        ),
      ),
    );
    expect((await kind(fetchBill("16132280949405"))).kind).toBe("notfound");
  });

  it("provider down -> upstream", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response("Provider exploded", 500, "text/plain")),
    );
    expect((await kind(fetchBill("16132280949405"))).kind).toBe("upstream");
  });

  it("network failure", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    expect((await kind(fetchBill("16132280949405"))).kind).toBe("network");
  }, 10_000);

  it("times out", async () => {
    vi.stubGlobal("fetch", pending);
    expect((await kind(fetchBill("16132280949405", { timeoutMs: 20 }))).kind).toBe("timeout");
  });

  it("can be cancelled", async () => {
    vi.stubGlobal("fetch", pending);
    const c = new AbortController();
    const p = kind(fetchBill("16132280949405", { signal: c.signal }));
    c.abort();
    expect((await p).kind).toBe("cancelled");
  });
});
