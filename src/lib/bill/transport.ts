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

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

/**
 * Resolve a provider redirect back to its upstream URL.
 *
 * Vercel only rewrites `/pitc/*`, so a relative `Location` such as
 * `/lescobill/general?refno=…` would resolve against the app origin and 404.
 * The dev proxy rewrites the same header to `/pitc/...`; both forms are
 * normalised here so the next request goes through the proxy again.
 */
function resolveRedirect(location: string, base: string): string {
  const resolved = new URL(location, base);
  const proxy = PROXIES.find(
    (item) => resolved.pathname === item.prefix || resolved.pathname.startsWith(`${item.prefix}/`),
  );
  if (!proxy) return resolved.href;
  const path = resolved.pathname.slice(proxy.prefix.length) || "/";
  return `https://${proxy.host}${path}${resolved.search}`;
}

function withoutBodyHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "content-type" || key.toLowerCase() === "content-length") continue;
    out[key] = value;
  }
  return out;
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

  // Follow redirects ourselves: the provider redirects to a path on its own
  // host, but the browser resolves a relative `Location` against the proxy
  // origin unless we map it back first.
  const work = (async () => {
    let currentUrl = url;
    let currentMethod = method;
    let currentBody = body;
    let currentHeaders = headers;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetch(proxied(currentUrl), {
        method: currentMethod,
        headers: currentHeaders,
        ...(currentBody !== undefined ? { body: currentBody } : {}),
        credentials: "include",
        cache: "no-store",
        redirect: "manual",
        ...(signal ? { signal } : {}),
      });

      const isRedirect = REDIRECT_STATUSES.has(response.status);
      const location = isRedirect ? (response.headers.get?.("location") ?? null) : null;
      if (!location) {
        const result: TransportResponse = {
          status: response.status,
          headers: normaliseHeaders(Object.fromEntries(response.headers.entries())),
          url: response.url || proxied(currentUrl),
        };
        if (binary) result.base64 = await toBase64(await response.arrayBuffer());
        else result.text = await response.text();
        return result;
      }

      currentUrl = resolveRedirect(location, currentUrl);
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) && currentMethod === "POST")
      ) {
        currentMethod = "GET";
        currentBody = undefined;
        currentHeaders = withoutBodyHeaders(currentHeaders);
      }
    }

    throw new Error("Too many redirects");
  })();
  return raceAbort(work, signal);
}
