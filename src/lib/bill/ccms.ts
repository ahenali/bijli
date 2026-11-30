/**
 * CAPTCHA-free bill lookup through PITC's CCMS portal.
 *
 * The Roshan Pakistan backend uses this JSON API with a 14-digit reference
 * number. It is much faster than the WebForms/CAPTCHA route, so the app tries
 * it first whenever the user enters a reference number. Everything still runs
 * on the phone: CapacitorHttp on Android, the Vite proxy in desktop dev.
 */
import type { RawBill } from "@/lib/fesco";
import { BillFetchError, type BillStage } from "./errors";
import type { ProviderBillPayload } from "./provider";
import { httpRequest } from "./transport";

const CCMS_HOST = "https://ccms.pitc.com.pk";
const BILL_URL = `${CCMS_HOST}/api/details/bill`;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// A single lookup is one request. The gap only matters for repeated lookups:
// CCMS answers with HTTP 429 when calls are fired in a burst.
const MIN_REQUEST_GAP_MS = import.meta.env.MODE === "test" ? 0 : 1000;
const RATE_LIMIT_BACKOFF_MS = import.meta.env.MODE === "test" ? 0 : 8000;
let lastRequestAt = 0;

type Json = Record<string, unknown>;

type FetchCcmsOptions = {
  reference: string;
  company: ProviderBillPayload["company"];
  includeHtml?: boolean;
  signal?: AbortSignal;
  onStage?: (stage: BillStage) => void;
};

/* -------------------------------------------------------------------------- */
/* Small JSON helpers — the portal omits fields and sends numbers as strings. */
/* -------------------------------------------------------------------------- */

const asObject = (value: unknown): Json =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};

const get = (value: unknown, key: string): unknown => asObject(value)[key];

function text(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

function num(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const cleaned = text(value).replace(/,/g, "");
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function amount(value: unknown): number | null {
  return num(value);
}

function digits(value: unknown): string {
  return text(value).replace(/\D/g, "");
}

function arrayOfObjects(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(asObject) : [];
}

const titleCase = (value: string) =>
  value
    .toLowerCase()
    .replace(
      /(^|[\s,/(-])([a-z])/g,
      (_, prefix: string, letter: string) => prefix + letter.toUpperCase(),
    );

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

function monthLabel(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})/);
  if (!match) return "";
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${match[1]!.slice(-2)}` : "";
}

function dateLabel(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "";
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${Number(match[3])} ${month} ${match[1]!.slice(-2)}` : "";
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new BillFetchError("cancelled", "Cancelled", 0);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new BillFetchError("cancelled", "Cancelled", 0));
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new BillFetchError("cancelled", "Cancelled", 0));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function pacedJson(url: string, signal?: AbortSignal): Promise<Json> {
  if (lastRequestAt) {
    const remaining = MIN_REQUEST_GAP_MS - (Date.now() - lastRequestAt);
    if (remaining > 0) await sleep(remaining, signal);
  }
  checkAborted(signal);
  lastRequestAt = Date.now();

  const headers = {
    "User-Agent": USER_AGENT,
    Accept: "application/json, text/javascript, */*; q=0.01",
    "Accept-Language": "en-US,en;q=0.9",
    "X-Requested-With": "XMLHttpRequest",
    Referer: `${CCMS_HOST}/FeederDetails`,
  };

  let response = await httpRequest(url, {
    method: "GET",
    headers,
    ...(signal ? { signal } : {}),
    connectTimeoutMs: 15_000,
    readTimeoutMs: 20_000,
  });

  if (response.status === 429) {
    await sleep(RATE_LIMIT_BACKOFF_MS, signal);
    checkAborted(signal);
    lastRequestAt = Date.now();
    response = await httpRequest(url, {
      method: "GET",
      headers,
      ...(signal ? { signal } : {}),
      connectTimeoutMs: 15_000,
      readTimeoutMs: 20_000,
    });
  }

  if (response.status === 422) {
    throw new BillFetchError("invalid", "That reference number was not accepted.", 422);
  }
  if (response.status === 404) {
    throw new BillFetchError("notfound", "No bill was found for that reference number.", 404);
  }
  if (response.status >= 400) {
    throw new BillFetchError("upstream", `CCMS returned HTTP ${response.status}`, response.status);
  }

  try {
    return asObject(JSON.parse(response.text ?? ""));
  } catch {
    throw new BillFetchError("upstream", "CCMS returned an unreadable response");
  }
}

/* -------------------------------------------------------------------------- */
/* CCMS JSON -> the app's shared RawBill shape                                 */
/* -------------------------------------------------------------------------- */

export function ccmsBillToRaw(
  payload: Json,
  reference: string,
  company: ProviderBillPayload["company"],
): RawBill {
  const bill = asObject(get(payload, "bill"));
  const basic = asObject(get(bill, "basicInfo"));
  const meters = arrayOfObjects(get(bill, "metersInfo"));
  const meter = meters[0] ?? {};
  const history = asObject(get(bill, "histInfo"));
  const companyCharges = asObject(get(basic, "companyCharges"));
  const govtCharges = asObject(get(basic, "govtCharges"));
  const net = asObject(get(bill, "netMeteringInfo"));

  const billMonth = monthLabel(text(get(basic, "billMonth")));
  const dueDate = dateLabel(text(get(basic, "billDueDate")));
  const current = amount(get(basic, "currAmntDue"));
  const netBill = amount(get(basic, "netBillAfterPayment")) ?? amount(get(basic, "netBill"));
  const arrears = amount(get(basic, "arrear"));
  const fpa = amount(get(basic, "totalFpa"));
  const surcharge = amount(get(basic, "LatePaymentSurcharge"));

  const billHistory: NonNullable<RawBill["bill_history"]> = [];
  for (let i = 1; i <= 13; i += 1) {
    const month = text(get(history, `gbHistMM${i}`));
    const match = month.match(/^([A-Za-z]{3})-?\s*'?(\d{2})$/);
    if (!match) continue;
    const normalized = `${titleCase(match[1]!)} ${match[2]}`;
    if (billMonth && normalized.toLowerCase() === billMonth.toLowerCase()) continue;
    billHistory.push({
      month: normalized,
      status: null,
      units: amount(get(history, `gbHistUnits${i}`)),
      bill: amount(get(history, `gbHistAssment${i}`)),
      payment: amount(get(history, `payment${i}`)),
    });
  }

  const rateLines = text(get(basic, "billCalc"))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const addressParts = [
    text(get(basic, "consumerAddress1")),
    text(get(basic, "consumerAddress2")),
  ].filter(Boolean);

  const raw: RawBill = {
    reference_number:
      digits(get(basic, "ckey")) || digits(get(basic, "refNo")) || digits(reference),
    consumer_id: text(get(basic, "appNo")),
    name: text(get(basic, "consumerName")),
    address: addressParts.join(", "),
    sub_division: text(get(basic, "subDivName")) || null,
    feeder: text(get(basic, "feederName")) || null,
    division: { name: text(get(basic, "divName")) || null, code: null },
    category: text(get(basic, "cons_cat")),
    meter_status: text(get(basic, "meter1Status")) || null,
    tariff: {
      category: text(get(basic, "cons_cat")) || text(get(basic, "tariffDescription")) || null,
      code: text(get(basic, "tariffCode")) || null,
      sanctioned_load_kw: amount(get(basic, "sactionLoad")),
    },
    connection_date: text(get(basic, "connDate")) || null,
    ntn: null,
    strn: null,
    current_mdi: text(get(meter, "mtrMdiPrsRead")) || null,
    meter: {
      number: text(get(meter, "mtrNo")) || null,
      multiplying_factor: amount(get(meter, "mtrKwhMF")),
      previous_reading: amount(get(meter, "mtrKwhPrvRead")),
      present_reading: amount(get(meter, "mtrKwhPrsRead")),
      units_consumed: amount(get(meter, "mtrKwhConsump")) ?? amount(get(basic, "totCurCons")),
      billed_units: amount(get(basic, "totCurCons")) ?? amount(get(meter, "mtrKwhConsump")),
    },
    charges_breakdown: {
      "Current Bill": { amount: current, amount_text: text(get(basic, "currAmntDue")) },
      "Total FPA": { amount: fpa, amount_text: text(get(basic, "totalFpa")) },
      Arrears: { amount: arrears, amount_text: text(get(basic, "arrear")) },
      Installment: {
        amount: amount(get(basic, "installment")),
        amount_text: text(get(basic, "installment")),
      },
      "Grand Total": { amount: netBill, amount_text: text(get(basic, "netBill")) },
    },
    charges_detail: {
      energy: {
        variable_chrg: text(get(companyCharges, "energyCharges")),
        fixed_chrg: text(get(companyCharges, "fixedCharges")),
        meter_rent: text(get(companyCharges, "meterRent")),
        service_rent: text(get(companyCharges, "serviceRent")),
        fc_sur: text(get(govtCharges, "fcSurcharge")),
        qta: text(get(companyCharges, "qtrTariffAdjustments")),
      },
      taxes: {
        ed: text(get(govtCharges, "electricityDuty")),
        tv_fee: text(get(govtCharges, "ptvFee")),
        gst: text(get(govtCharges, "gst")),
        itax: text(get(govtCharges, "incomeTax")),
        extra_tax: text(get(govtCharges, "extraTax")),
        further_tax: text(get(govtCharges, "furtherTax")),
      },
      fpa: {
        fpa_energy: text(get(companyCharges, "varFPA")),
        ed: text(get(govtCharges, "edFpa")),
        gst: text(get(govtCharges, "gstFpa")),
        itax: text(get(govtCharges, "itFpa")),
      },
      energy_total: amount(get(companyCharges, "energyCharges")),
      taxes_total: amount(get(govtCharges, "gst")),
      fpa_total: fpa,
    },
    rate_calculation: rateLines,
    dates: {
      bill_month: billMonth,
      reading_date: text(get(basic, "meterReadDate")),
      issue_date: text(get(basic, "issueDate")).replace(/-/g, " "),
      due_date: dueDate,
    },
    payable: {
      within_due_date: { amount: netBill, amount_text: text(get(basic, "netBill")) },
      ...(surcharge && surcharge > 0
        ? {
            after_due_date: [
              {
                period: "After due date",
                amount: (netBill ?? 0) + surcharge,
                late_payment_surcharge: surcharge,
              },
            ],
          }
        : {}),
    },
    bill_history: billHistory,
    barcode_caption: text(get(basic, "barCodeMsg")) || null,
    bill_text: JSON.stringify(basic),
    // Keep net-metering data on the raw bill even though the summary only
    // shows the billed units; the printable copy below displays it.
    ...(Object.keys(net).length ? { meter: { ...rawMeter(meter), net_metering: net } } : {}),
  };

  return raw;
}

function rawMeter(meter: Json): NonNullable<RawBill["meter"]> {
  return {
    number: text(get(meter, "mtrNo")) || null,
    multiplying_factor: amount(get(meter, "mtrKwhMF")),
    previous_reading: amount(get(meter, "mtrKwhPrvRead")),
    present_reading: amount(get(meter, "mtrKwhPrsRead")),
    units_consumed: amount(get(meter, "mtrKwhConsump")),
    billed_units: amount(get(meter, "mtrKwhConsump")),
  };
}

/* -------------------------------------------------------------------------- */
/* A print-friendly bill copy, built locally from the JSON                    */
/* -------------------------------------------------------------------------- */

const escapeHtml = (value: unknown) =>
  text(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const money = (value: unknown) => {
  const n = num(value);
  return n === null ? "—" : n.toLocaleString("en-PK", { maximumFractionDigits: 2 });
};

function detailRows(raw: RawBill): string {
  const rows: [string, unknown][] = [
    ["Reference no", raw.reference_number],
    ["Consumer ID", raw.consumer_id],
    ["Name", raw.name],
    ["Address", raw.address],
    ["Division / sub division", [raw.division?.name, raw.sub_division].filter(Boolean).join(" / ")],
    ["Feeder", raw.feeder],
    ["Tariff", [raw.tariff?.category, raw.tariff?.code].filter(Boolean).join(" · ")],
    ["Sanctioned load (kW)", raw.tariff?.sanctioned_load_kw],
    ["Connection date", raw.connection_date],
    ["Bill month", raw.dates?.bill_month],
    ["Reading date", raw.dates?.reading_date],
    ["Issue date", raw.dates?.issue_date],
    ["Due date", raw.dates?.due_date],
  ];
  return rows
    .map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join("");
}

function chargeRows(raw: RawBill): string {
  const breakdown = raw.charges_breakdown ?? {};
  return Object.entries(breakdown)
    .map(
      ([label, value]) =>
        `<tr><th>${escapeHtml(label)}</th><td>Rs ${money(value?.amount ?? value?.amount_text)}</td></tr>`,
    )
    .join("");
}

function historyRows(raw: RawBill): string {
  return (raw.bill_history ?? [])
    .map(
      (row) =>
        `<tr><td>${escapeHtml(row.month)}</td><td>${escapeHtml(row.units)}</td><td>Rs ${money(row.bill)}</td><td>Rs ${money(row.payment)}</td></tr>`,
    )
    .join("");
}

function renderCcmsHtml(raw: RawBill, company: string, sourceUrl: string): string {
  const meter = raw.meter ?? {};
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<base href="${escapeHtml(sourceUrl)}">
<title>${escapeHtml(company.toUpperCase())} bill details</title>
<style>
@page { size: A4; margin: 12mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #eceff3; color: #111; }
body { font: 13px/1.45 Arial, Helvetica, sans-serif; }
#bijli-official-bills { width: max-content; min-width: 100%; display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 12px; }
.a4-container.maincontent { width: 210mm; min-height: 297mm; padding: 14mm; background: #fff; box-shadow: 0 2px 10px rgba(0,0,0,.12); }
h1 { margin: 0 0 2px; font-size: 21px; letter-spacing: .06em; }
h2 { margin: 20px 0 6px; font-size: 13px; text-transform: uppercase; letter-spacing: .08em; border-bottom: 1px solid #bbb; padding-bottom: 4px; }
.sub { margin: 0 0 14px; color: #555; font-size: 11px; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 5px 7px; border-bottom: 1px solid #e3e3e3; text-align: left; vertical-align: top; }
th { width: 42%; color: #444; font-weight: 600; }
td.num, th.num { text-align: right; width: auto; }
.total { font-size: 17px; font-weight: 700; }
.foot { margin-top: 18px; color: #666; font-size: 10px; }
@media print { html, body { background: #fff; } #bijli-official-bills { display: block; padding: 0; } .a4-container.maincontent { width: auto; min-height: 0; padding: 0; box-shadow: none; } }
</style></head>
<body><main id="bijli-official-bills"><article class="a4-container maincontent">
<h1>${escapeHtml(company.toUpperCase())} · BILL DETAILS</h1>
<p class="sub">From PITC CCMS · generated on your device from the provider's bill data</p>
<h2>Connection</h2>
<table>${detailRows(raw)}</table>
<h2>Meter reading</h2>
<table>
<tr><th>Meter no</th><td>${escapeHtml(meter["number"])}</td></tr>
<tr><th>Previous reading</th><td class="num">${escapeHtml(meter["previous_reading"])}</td></tr>
<tr><th>Present reading</th><td class="num">${escapeHtml(meter["present_reading"])}</td></tr>
<tr><th>Multiplier</th><td class="num">${escapeHtml(meter["multiplying_factor"])}</td></tr>
<tr><th>Units billed</th><td class="num">${escapeHtml(meter["billed_units"])}</td></tr>
</table>
<h2>Charges</h2>
<table>${chargeRows(raw)}</table>
<p class="total">Total to pay by the due date: Rs ${money(raw.payable?.within_due_date?.amount ?? raw.charges_breakdown?.["Grand Total"]?.amount)}</p>
<h2>Bill calculation</h2>
<table>${(raw.rate_calculation ?? [])
    .map((line) => `<tr><td>${escapeHtml(line)}</td></tr>`)
    .join("")}</table>
<h2>Recent bills</h2>
<table><thead><tr><th>Month</th><th class="num">Units</th><th class="num">Bill</th><th class="num">Paid</th></tr></thead><tbody>${historyRows(raw)}</tbody></table>
<p class="foot">Barcode caption: ${escapeHtml(raw.barcode_caption)}</p>
</article></main></body></html>`;
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                  */
/* -------------------------------------------------------------------------- */

export async function fetchCcmsBill(options: FetchCcmsOptions): Promise<ProviderBillPayload> {
  const reference = digits(options.reference);
  if (!/^\d{14}$/.test(reference)) {
    throw new BillFetchError("invalid", "A reference number must be 14 digits.", 400);
  }

  checkAborted(options.signal);
  options.onStage?.("connecting");
  let response = await pacedJson(
    `${BILL_URL}?reference=${encodeURIComponent(reference)}`,
    options.signal,
  );

  if (text(get(response, "message")).toLowerCase() !== "success") {
    throw new BillFetchError("notfound", "No bill was found for that reference number.", 404);
  }

  let bill = asObject(get(response, "bill"));
  const basic: Json = { ...asObject(get(bill, "basicInfo")) };

  // The bill response normally includes the consumer name. Older records can
  // omit it; in that case one extra JSON call fills the gap.
  if (!text(get(basic, "consumerName"))) {
    options.onStage?.("reading");
    const userResponse = await pacedJson(
      `${CCMS_HOST}/api/details/user?reference=${encodeURIComponent(reference)}`,
      options.signal,
    );
    const user = asObject(get(userResponse, "user"));
    for (const [from, to] of [
      ["NAME", "consumerName"],
      ["FNAME", "consumerFName"],
      ["ADDR1", "consumerAddress1"],
      ["ADDR2", "consumerAddress2"],
      ["TARIFF", "tariffCode"],
    ] as const) {
      const value = get(user, from);
      if (text(value)) basic[to] = value;
    }
    bill = { ...bill, basicInfo: basic };
    response = { ...response, bill };
  }

  checkAborted(options.signal);
  options.onStage?.("reading");
  const raw = ccmsBillToRaw(response, reference, options.company);
  const payload: ProviderBillPayload = {
    success: true,
    cached: false,
    fetched_at: new Date().toISOString(),
    source: BILL_URL,
    company: options.company,
    queried_with: { consumer_id: null, reference_no: reference },
    bills: [raw],
    bill: raw,
  };
  if (options.includeHtml) payload.bill_html = renderCcmsHtml(raw, options.company, BILL_URL);
  return payload;
}
