/** The ten DISCOs on PITC's shared bill portal. K-Electric is not one of them. */
export const BILL_PROVIDERS = [
  { code: "fesco", label: "FESCO", name: "Faisalabad Electric Supply Company" },
  { code: "iesco", label: "IESCO", name: "Islamabad Electric Supply Company" },
  { code: "gepco", label: "GEPCO", name: "Gujranwala Electric Power Company" },
  { code: "lesco", label: "LESCO", name: "Lahore Electric Supply Company" },
  { code: "mepco", label: "MEPCO", name: "Multan Electric Power Company" },
  { code: "pesco", label: "PESCO", name: "Peshawar Electric Supply Company" },
  { code: "hesco", label: "HESCO", name: "Hyderabad Electric Supply Company" },
  { code: "sepco", label: "SEPCO", name: "Sukkur Electric Supply Company" },
  { code: "qesco", label: "QESCO", name: "Quetta Electric Supply Company" },
  { code: "tesco", label: "TESCO", name: "Tribal Electric Supply Company" },
] as const;

export type BillProvider = (typeof BILL_PROVIDERS)[number]["code"];

export const PROVIDER_CODES = new Set<string>(BILL_PROVIDERS.map((provider) => provider.code));

export function isBillProvider(value: string): value is BillProvider {
  return PROVIDER_CODES.has(value);
}

export function providerLabel(provider: BillProvider): string {
  return BILL_PROVIDERS.find((item) => item.code === provider)?.label ?? "Electricity";
}

export function providerName(provider: BillProvider): string {
  return BILL_PROVIDERS.find((item) => item.code === provider)?.name ?? "Electricity provider";
}
