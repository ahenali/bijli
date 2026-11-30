import type { BillMode } from "@/lib/calc";
import { BILL_DEFAULTS } from "@/lib/tariff";

export type BillState = typeof BILL_DEFAULTS & {
  mode: BillMode;
  consumer: "regular" | "protected";
  wholeAtSlab: boolean;
  split: number;
  /** `arrears` is stored as a positive amount; this says whether it is money owed or a credit. */
  arrearsCredit: boolean;
};

export const initialBill: BillState = {
  ...BILL_DEFAULTS,
  mode: "flat",
  consumer: "regular",
  wholeAtSlab: true,
  split: 1,
  arrearsCredit: false,
};

export type HistoryEntry = {
  id: string;
  date: string;
  units: number;
  rate: number;
  total: number;
  /** Absent on entries saved by older versions. */
  mode?: BillMode;
  /** Full calculator inputs at save time, so the bill can be restored. Absent on older entries. */
  snapshot?: BillState;
};
export type Appliance = { id: string; name: string; watts: string; hours: string };
export type MeterState = { last: string; today: string; lastDate: string; todayDate: string };

export type ToastMsg = { id: number; message: string; action?: { label: string; run: () => void } };
export type Notify = (message: string, action?: ToastMsg["action"]) => void;
