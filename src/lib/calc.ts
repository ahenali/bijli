import { LATE_FEE_PCT, PROTECTED_LIMIT, PROTECTED_SLABS, REGULAR_SLABS, type Slab } from "./tariff";

export type BillMode = "flat" | "slab" | "net";

/** Net-metering registers, in kWh. Net units = import minus export, per time-of-use band. */
export type NetInputs = {
  importOff: number;
  importPeak: number;
  exportOff: number;
  exportPeak: number;
  offRate: number;
  peakRate: number;
};

export type BillInputs = {
  mode: BillMode;
  consumer: "regular" | "protected";
  wholeAtSlab: boolean;
  /** Ignored in net mode, where units come from the import/export registers. */
  units: number;
  rate: number;
  fpa: number;
  gst: number;
  duty: number;
  load: number;
  fixedPerKw: number;
  other: number;
  /** F.C. surcharge, Rs per unit. */
  surcharge: number;
  /** Quarterly tariff adjustment, Rs per unit. */
  qta: number;
  incomeTax: number;
  split: number;
  net: NetInputs;
  /** Balance carried from earlier bills. Positive = you owe it, negative = credit. */
  arrears: number;
};

export type BillResult = {
  units: number;
  energy: number;
  fpa: number;
  duty: number;
  fixed: number;
  gst: number;
  other: number;
  surcharge: number;
  qta: number;
  incomeTax: number;
  /** The current bill, rounded to whole rupees like the printed one. */
  total: number;
  perUnit: number;
  each: number;
  effectiveRate: number;
  /** Current bill + arrears. Zero or below means nothing is due. */
  payable: number;
  /**
   * Estimated late-payment surcharge if paid after the last date. Worked out from a real FESCO bill:
   * 10% of the net electricity charges (energy, fixed, F.C. surcharge, QTA: before tax and FPA).
   */
  lateFee: number;
  credit: boolean;
  netOff: number;
  netPeak: number;
  surplusOff: number;
  surplusPeak: number;
};

export const num = (s: string | number | undefined | null): number => {
  const n = typeof s === "number" ? s : parseFloat(String(s ?? ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function activeSlabs(units: number, consumer: BillInputs["consumer"]): Slab[] {
  return consumer === "protected" && units <= PROTECTED_LIMIT ? PROTECTED_SLABS : REGULAR_SLABS;
}

export function slabIndex(units: number, slabs: Slab[]): number {
  const i = slabs.findIndex((s) => units <= s.to);
  return i === -1 ? slabs.length - 1 : i;
}

export function slabPortion(units: number, s: Slab): number {
  return Math.max(0, Math.min(units, s.to) - (s.from - 1));
}

export function slabEnergy(
  units: number,
  consumer: BillInputs["consumer"],
  wholeAtSlab: boolean,
): number {
  if (units <= 0) return 0;
  const slabs = activeSlabs(units, consumer);
  const isProtected = slabs === PROTECTED_SLABS;
  if (wholeAtSlab && !isProtected) return units * (slabs[slabIndex(units, slabs)]?.rate ?? 0);
  return slabs.reduce((sum, s) => sum + slabPortion(units, s) * s.rate, 0);
}

/** Net units per band. Export beyond import in a band bills nothing and shows up as surplus. */
export function netUnits(n: NetInputs) {
  const netOff = Math.max(0, n.importOff - n.exportOff);
  const netPeak = Math.max(0, n.importPeak - n.exportPeak);
  return {
    netOff,
    netPeak,
    units: netOff + netPeak,
    surplusOff: Math.max(0, n.exportOff - n.importOff),
    surplusPeak: Math.max(0, n.exportPeak - n.importPeak),
  };
}

/**
 * Bill rules below were checked line-by-line against a printed FESCO net-metering bill:
 *  - electricity duty is charged on energy + FPA + QTA (not on fixed charges or F.C. surcharge)
 *  - GST is charged on everything FESCO bills plus the duty, then rounded to a whole rupee
 *  - the current bill is rounded to a whole rupee
 */
export function computeBill(i: BillInputs): BillResult {
  const net = i.mode === "net" ? netUnits(i.net) : null;
  const units = net ? net.units : Math.max(0, i.units);
  const energy = net
    ? net.netOff * i.net.offRate + net.netPeak * i.net.peakRate
    : i.mode === "flat"
      ? units * i.rate
      : slabEnergy(units, i.consumer, i.wholeAtSlab);
  const fpa = units * i.fpa;
  const surcharge = units * i.surcharge;
  const qta = units * i.qta;
  const duty = (energy + fpa + qta) * (i.duty / 100);
  const fixed = i.load * i.fixedPerKw;
  const gst = Math.round((energy + fpa + surcharge + qta + fixed + duty) * (i.gst / 100));
  const other = i.other;
  const incomeTax = i.incomeTax || 0;
  const total = Math.round(energy + fpa + surcharge + qta + duty + fixed + gst + other + incomeTax);
  const split = Math.max(1, Math.round(i.split));
  const payable = total + i.arrears;
  return {
    units,
    energy,
    fpa,
    duty,
    fixed,
    gst,
    other,
    surcharge,
    qta,
    incomeTax,
    total,
    perUnit: units > 0 ? total / units : 0,
    each: total / split,
    effectiveRate: units > 0 ? energy / units : 0,
    payable,
    lateFee:
      payable > 0 ? Math.round(((energy + fixed + surcharge + qta) * LATE_FEE_PCT) / 100) : 0,
    credit: payable <= 0 && i.arrears < 0,
    netOff: net?.netOff ?? 0,
    netPeak: net?.netPeak ?? 0,
    surplusOff: net?.surplusOff ?? 0,
    surplusPeak: net?.surplusPeak ?? 0,
  };
}

/**
 * Re-price a bill for a different number of units (meter projection, appliance estimate).
 * In net mode there is no single "units" input, so the current blended net rate is used.
 */
export function withUnits(i: BillInputs, units: number): BillInputs {
  if (i.mode !== "net") return { ...i, units };
  const r = computeBill(i);
  const rate = r.units > 0 ? r.energy / r.units : (i.net.offRate + i.net.peakRate) / 2;
  return { ...i, mode: "flat", rate, units };
}

export function applianceKwh(list: { watts: number; hours: number }[]): number {
  return list.reduce((s, a) => s + (a.watts * a.hours * 30) / 1000, 0);
}

export type MeterResult =
  | { ok: false; errors: { reading?: string; date?: string }; empty: boolean }
  | { ok: true; used: number; days: number; daily: number; projected: number };

export function meterProjection(
  last: string,
  today: string,
  lastDate: string,
  todayDate: string,
): MeterResult {
  const errors: { reading?: string; date?: string } = {};
  if (last === "" || today === "" || !lastDate || !todayDate)
    return { ok: false, errors, empty: true };
  const a = parseFloat(last);
  const b = parseFloat(today);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { ok: false, errors, empty: true };
  const from = Date.parse(lastDate);
  const to = Date.parse(todayDate);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return { ok: false, errors, empty: true };
  if (b < a) errors.reading = "Today's reading is lower than the last bill. Check both numbers.";
  const days = Math.round((to - from) / 86400000);
  if (!Number.isFinite(days)) return { ok: false, errors, empty: true };
  if (days < 0) errors.date = "Today is before the last bill date. Pick a later date.";
  else if (days === 0)
    errors.date = "Dates are the same day. Wait a day or pick an earlier bill date.";
  if (errors.reading || errors.date) return { ok: false, errors, empty: false };
  const used = b - a;
  const daily = used / days;
  return { ok: true, used, days, daily, projected: daily * 30 };
}
