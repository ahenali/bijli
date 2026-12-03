/**
 * HTTP transport for the bill lookup.
 *
 * On Android the request goes through Capacitor's native bridge: no CORS, and —
 * unlike a browser fetch — it can send and read the ASP.NET session cookies the
 * CAPTCHA check depends on. In a desktop browser (development) the same calls
 * are proxied by Vite so cookies behave normally.
 */
import { Capacitor, CapacitorHttp } from "@capacitor/core";

export type TransportResponse = {
  status: number;
  headers: Record<string, string>;
  /** Present unless `binary` was requested. */
  text?: string;
  /** Base64 payload when `binary` was requested. */
  base64?: string;
  url: string;
};

export type TransportRequest = {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  binary?: boolean;
  signal?: AbortSignal;
  connectTimeoutMs?: number;
  readTimeoutMs?: number;
};

export const isNative = () => Capacitor.isNativePlatform();

/** Browser dev proxies; Android uses the original HTTPS URLs via CapacitorHttp. */
const PROXIES: { host: string; prefix: string }[] = [
  { host: "bill.pitc.com.pk", prefix: "/pitc" },
  { host: "ccms.pitc.com.pk", prefix: "/ccms" },
];

function proxied(url: string): string {
  const parsed = new URL(url);
  const proxy = PROXIES.find((item) => parsed.hostname === item.host);
  if (!proxy) return url;
  return `${proxy.prefix}${parsed.pathname}${parsed.search}`;
}

function abortError(): DOMException {
  return new DOMException("The request was cancelled.", "AbortError");
}

function raceAbort<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function normaliseHeaders(headers: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (value == null) continue;
    out[key.toLowerCase()] = String(value);
  }
  return out;
}

async function toBase64(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const MAX_REDIRECTS = 5;

function proxyFor(url: string): (typeof PROXIES)[number] | undefined {
  try {
    const { hostname } = new URL(url);
    return PROXIES.find((item) => item.host === hostname);
  } catch {
    return undefined;
  }
}

function withoutBodyHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "content-type" || key.toLowerCase() === "content-length") continue;
    out[key] = value;
  }
  return out;
}

async function readResponse(
  response: Response,
  binary: boolean,
  fallbackUrl: string,
): Promise<TransportResponse> {
  const result: TransportResponse = {
    status: response.status,
    headers: normaliseHeaders(Object.fromEntries(response.headers.entries())),
    url: response.url || fallbackUrl,
  };
  if (binary) result.base64 = await toBase64(await response.arrayBuffer());
  else result.text = await response.text();
  return result;
}

export async function httpRequest(
  url: string,
  request: TransportRequest = {},
): Promise<TransportResponse> {
  const {
    method = "GET",
    headers = {},
    body,
    binary = false,
    signal,
    connectTimeoutMs = 20_000,
    readTimeoutMs = 30_000,
  } = request;

  if (signal?.aborted) throw abortError();

  if (isNative()) {
    const work = CapacitorHttp.request({
      url,
      method,
      headers,
      ...(body !== undefined ? { data: body } : {}),
      responseType: binary ? "arraybuffer" : "text",
      connectTimeout: connectTimeoutMs,
      readTimeout: readTimeoutMs,
    }).then((response) => {
      const result: TransportResponse = {
        status: response.status,
        headers: normaliseHeaders(response.headers as Record<string, unknown>),
        url: response.url || url,
      };
      if (binary) result.base64 = String(response.data ?? "").replace(/\s+/g, "");
      else
        result.text =
          typeof response.data === "string" ? response.data : JSON.stringify(response.data);
      return result;
    });
    return raceAbort(work, signal);
  }

  // The browser follows redirects for us, but a relative provider `Location`
  // such as `/lescobill/general` resolves against the app origin instead of the
  // provider host. When that happens, replay the final URL through the proxy.
  const work = (async () => {
    let currentUrl = url;
    let currentMethod = method;
    let currentBody = body;
    let currentHeaders = headers;
    const proxy = proxyFor(url);

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetch(proxied(currentUrl), {
        method: currentMethod,
        headers: currentHeaders,
        ...(currentBody !== undefined ? { body: currentBody } : {}),
        credentials: "include",
        cache: "no-store",
        ...(signal ? { signal } : {}),
      });

      if (proxy && response.redirected) {
        try {
          const final = new URL(response.url);
          if (!final.pathname.startsWith(`${proxy.prefix}/`)) {
            // A 302 turns the form POST into a plain GET of the bill page.
            currentUrl = `https://${proxy.host}${final.pathname}${final.search}`;
            currentMethod = "GET";
            currentBody = undefined;
            currentHeaders = withoutBodyHeaders(currentHeaders);
            continue;
          }
        } catch {
          /* unusual URL: use the response as-is */
        }
      }

      return readResponse(response, binary, proxied(currentUrl));
    }

    throw new Error("Too many redirects");
  })();
  return raceAbort(work, signal);
}
