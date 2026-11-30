/**
 * Bill lookups run entirely on the device.
 *
 * - 14-digit reference numbers use PITC's CCMS JSON API (fast, no CAPTCHA).
 * - The official full bill copy can be fetched from PITC's WebForms page, but
 *   only after the user solves the CAPTCHA themselves. No auto-solver.
 */
import type { RawBill } from "@/lib/fesco";
import { fetchCcmsBill } from "./ccms";
import { BillFetchError, type BillStage } from "./errors";
import { parseHtml } from "./dom";
import { parseBillPage, extractBillHtml } from "./parse";
import { isBillProvider, type BillProvider } from "./providers";
import { httpRequest, type TransportResponse } from "./transport";

export { BillFetchError, type BillFetchErrorKind, type BillStage } from "./errors";

export const PITC_HOST = "https://bill.pitc.com.pk";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/** A 14-digit number is a reference number. */
export type BillLookupKind = "reference";

export function lookupKindFor(value: string): BillLookupKind {
  void value;
  return "reference";
}

export type ProviderBillPayload = {
  success: true;
  cached: boolean;
  fetched_at: string;
  source: string;
  company: BillProvider;
  queried_with: { consumer_id: string | null; reference_no: string | null };
  bills: RawBill[];
  bill?: RawBill;
  bill_html?: string;
};

export type FetchBillOptions = {
  company: string;
  consumerId?: string | null;
  referenceNo?: string | null;
  lookup?: BillLookupKind;
  ru?: string;
  includeHtml?: boolean;
  signal?: AbortSignal;
  onStage?: (stage: BillStage) => void;
};

/* -------------------------------------------------------------------------- */
/* Cookie jar                                                                 */
/* -------------------------------------------------------------------------- */

type CookieJar = Map<string, string>;

const COOKIE_ATTRIBUTES = new Set([
  "path",
  "expires",
  "domain",
  "samesite",
  "httponly",
  "secure",
  "max-age",
  "version",
  "comment",
  "priority",
]);

function absorbCookies(jar: CookieJar, header: string | undefined): void {
  if (!header) return;
  const pattern = /(?:^|[;,])\s*([A-Za-z0-9_.\-]+)=([^;,]*)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(header))) {
    const name = match[1]!;
    const value = match[2]!.trim();
    if (!name || COOKIE_ATTRIBUTES.has(name.toLowerCase())) continue;
    if (value) jar.set(name, value);
  }
}

function cookieHeader(jar: CookieJar): string | undefined {
  if (!jar.size) return undefined;
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new BillFetchError("cancelled", "Cancelled", 0);
}

async function request(
  url: string,
  jar: CookieJar,
  options: {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    binary?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<TransportResponse> {
  const cookie = cookieHeader(jar);
  const response = await httpRequest(url, {
    method: options.method ?? "GET",
    headers: {
      "User-Agent": USER_AGENT,
      "Accept-Language": "en-US,en;q=0.9",
      ...options.headers,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(options.body !== undefined ? { body: options.body } : {}),
    ...(options.binary ? { binary: true } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  absorbCookies(jar, response.headers["set-cookie"]);
  return response;
}

function hiddenFields(pageHtml: string): Record<string, string> {
  const doc = parseHtml(pageHtml);
  const fields: Record<string, string> = {};
  for (const name of [
    "__VIEWSTATE",
    "__VIEWSTATEGENERATOR",
    "__EVENTVALIDATION",
    "__RequestVerificationToken",
  ]) {
    const input = doc.querySelector(`input[name="${name}"]`);
    if (input) fields[name] = input.getAttribute("value") ?? "";
  }
  return fields;
}

type Classified = { kind: "bill" } | { kind: "not_found" } | { kind: "error"; message: string };

function classify(html: string): Classified {
  if (html.includes("bill-not-found__title")) return { kind: "not_found" };
  if (html.includes("a4-container")) return { kind: "bill" };
  const match = html.match(/<div id="ua"[^>]*>([\s\S]*?)<\/div>/);
  const message = match ? match[1]!.replace(/<[^>]+>/g, "").trim() : "";
  return { kind: "error", message: message || "Unexpected response from bill server" };
}

function normalizeCompany(company: string): BillProvider {
  const value = company.toLowerCase();
  if (!isBillProvider(value)) {
    throw new BillFetchError("invalid", "Choose a supported electricity provider.", 400);
  }
  return value;
}

function normalizeReference(reference: string): string {
  const number = reference.replace(/\D/g, "");
  if (!/^\d{14}$/.test(number)) {
    throw new BillFetchError(
      "invalid",
      "Enter the 14-digit reference number printed on your bill.",
      400,
    );
  }
  return number;
}

/* -------------------------------------------------------------------------- */
/* CCMS lookup                                                                */
/* -------------------------------------------------------------------------- */

export async function fetchProviderBill(options: FetchBillOptions): Promise<ProviderBillPayload> {
  const company = normalizeCompany(options.company);
  const number = String(options.referenceNo ?? options.consumerId ?? "").trim();
  const reference = normalizeReference(number);
  return fetchCcmsBill({
    reference,
    company,
    includeHtml: options.includeHtml ?? false,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.onStage ? { onStage: options.onStage } : {}),
  });
}

/* -------------------------------------------------------------------------- */
/* Manual PITC official-bill session                                          */
/* -------------------------------------------------------------------------- */

export type PitcBillSession = {
  captchaDataUrl: string;
  /** Submit the code the user typed. Throws BillFetchError; "blocked" means wrong/expired captcha. */
  submit: (code: string, opts?: { signal?: AbortSignal }) => Promise<ProviderBillPayload>;
  /** Refresh the CAPTCHA image while keeping the same page session. */
  refresh: (opts?: { signal?: AbortSignal }) => Promise<string>;
};

export async function startPitcBillSession(options: {
  company: string;
  referenceNo: string;
  signal?: AbortSignal;
  onStage?: (stage: BillStage) => void;
}): Promise<PitcBillSession> {
  const company = normalizeCompany(options.company);
  const reference = normalizeReference(options.referenceNo);
  const baseUrl = `${PITC_HOST}/${company}bill`;
  const jar: CookieJar = new Map();
  let fields: Record<string, string> = {};

  const loadCaptcha = async (signal?: AbortSignal): Promise<string> => {
    checkAborted(signal);
    options.onStage?.("connecting");
    const pageResponse = await request(baseUrl, jar, { ...(signal ? { signal } : {}) });
    if (pageResponse.status >= 400) {
      throw new BillFetchError("upstream", `Search page returned HTTP ${pageResponse.status}`);
    }
    const page = pageResponse.text ?? "";
    fields = hiddenFields(page);
    const doc = parseHtml(page);
    const captchaSrc = doc.querySelector("img#captchaImage")?.getAttribute("src");
    if (!captchaSrc) {
      throw new BillFetchError("upstream", "CAPTCHA image not found on page");
    }

    options.onStage?.("loading-captcha");
    const captchaResponse = await request(new URL(captchaSrc, PITC_HOST).href, jar, {
      binary: true,
      ...(signal ? { signal } : {}),
    });
    if (captchaResponse.status >= 400 || !captchaResponse.base64) {
      throw new BillFetchError("upstream", "Failed to download CAPTCHA image");
    }
    return `data:image/png;base64,${captchaResponse.base64}`;
  };

  const captchaDataUrl = await loadCaptcha(options.signal);

  const session: PitcBillSession = {
    captchaDataUrl,
    async refresh(opts = {}) {
      const dataUrl = await loadCaptcha(opts.signal);
      session.captchaDataUrl = dataUrl;
      return dataUrl;
    },
    async submit(code: string, opts = {}) {
      const captcha = code.trim();
      if (!captcha) {
        throw new BillFetchError("invalid", "Enter the code shown in the image.", 400);
      }
      checkAborted(opts.signal);
      options.onStage?.("verifying");

      const form = new URLSearchParams({
        ...fields,
        __LASTFOCUS: "",
        __EVENTTARGET: "",
        __EVENTARGUMENT: "",
        rbSearchByList: "refno",
        searchTextBox: reference,
        ruCodeTextBox: "",
        captchaInput: captcha,
        btnSearch: "Search",
      });

      const resultResponse = await request(baseUrl, jar, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: baseUrl,
          Origin: PITC_HOST,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        body: form.toString(),
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      if (resultResponse.status >= 400) {
        throw new BillFetchError("upstream", `Bill search returned HTTP ${resultResponse.status}`);
      }

      const html = resultResponse.text ?? "";
      const result = classify(html);
      if (result.kind === "not_found") {
        throw new BillFetchError(
          "notfound",
          "No bill found for this number. It may be invalid, or no bill is currently issued.",
          404,
        );
      }
      if (result.kind === "error") {
        if (/captcha/i.test(result.message)) {
          throw new BillFetchError("blocked", result.message, 422);
        }
        throw new BillFetchError("invalid", result.message, 422);
      }

      options.onStage?.("reading");
      const parsed = parseBillPage(html);
      if (!parsed.bills.length) {
        throw new BillFetchError(
          "notfound",
          "No bill found for this number. It may be invalid, or no bill is currently issued.",
          404,
        );
      }
      const payload: ProviderBillPayload = {
        success: true,
        cached: false,
        fetched_at: new Date().toISOString(),
        source: baseUrl,
        company,
        queried_with: { consumer_id: null, reference_no: reference },
        bills: parsed.bills,
        bill_html: extractBillHtml(html, baseUrl),
      };
      if (parsed.bills.length === 1) payload.bill = parsed.bills[0]!;
      return payload;
    },
  };

  return session;
}
