// All tariff numbers live here. Update when NEPRA revises rates.
export type Slab = { from: number; to: number; rate: number };

export const REGULAR_SLABS: Slab[] = [
  { from: 1, to: 100, rate: 22.44 },
  { from: 101, to: 200, rate: 28.91 },
  { from: 201, to: 300, rate: 33.1 },
  { from: 301, to: 400, rate: 37.99 },
  { from: 401, to: 500, rate: 40.22 },
  { from: 501, to: 600, rate: 41.62 },
  { from: 601, to: 700, rate: 42.76 },
  { from: 701, to: Infinity, rate: 47.69 },
];

export const PROTECTED_SLABS: Slab[] = [
  { from: 1, to: 100, rate: 10.54 },
  { from: 101, to: 200, rate: 13.01 },
];

export const PROTECTED_LIMIT = 200;

export const BILL_DEFAULTS = {
  units: "250",
  rate: "38",
  fpa: "0",
  gst: "18",
  duty: "1.5",
  load: "2",
  fixedPerKw: "275",
  other: "35",
  surcharge: "0",
  qta: "0",
  incomeTax: "0",
  arrears: "0",
  importOff: "0",
  importPeak: "0",
  exportOff: "0",
  exportPeak: "0",
  offRate: "40.53",
  peakRate: "46.85",
};

/** Late-payment surcharge, as a % of net electricity charges (matches a real FESCO bill: Rs 337 on Rs 3,365). */
export const LATE_FEE_PCT = 10;

export const SPLIT_MIN = 1;
export const SPLIT_MAX = 20;
export const HISTORY_MAX = 30;

export const APPLIANCE_PRESETS = [
  { name: "Fan", watts: 75, hours: 10 },
  { name: "LED bulb", watts: 10, hours: 6 },
  { name: "AC 1.5 ton", watts: 1500, hours: 8 },
  { name: "Fridge", watts: 150, hours: 24 },
  { name: "Iron", watts: 1000, hours: 1 },
  { name: "TV", watts: 100, hours: 5 },
  { name: "Washing machine", watts: 500, hours: 1 },
  { name: "Water pump", watts: 750, hours: 1 },
  { name: "Inverter AC", watts: 900, hours: 8 },
];
