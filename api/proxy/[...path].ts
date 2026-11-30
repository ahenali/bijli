/**
 * Vercel proxy for the two PITC hosts used by the browser build.
 *
 * The Android APK talks to PITC directly through CapacitorHttp. On the web,
 * browsers cannot call those hosts (CORS), and the CAPTCHA session needs
 * cookies, so Vercel forwards `/pitc/*` and `/ccms/*` to the real provider.
 * Cookie names are namespaced per provider so the two sessions cannot mix.
 */
export const config = { runtime: "edge" };

const HOSTS = {
  pitc: "https://bill.pitc.com.pk",
  ccms: "https://ccms.pitc.com.pk",
} as const;

const COOKIE_PREFIXES = {
  pitc: "bijli_pitc_",
  ccms: "bijli_ccms_",
} as const;

const FORWARD_HEADERS = [
  "accept",
  "accept-language",
  "content-type",
  "origin",
  "referer",
  "user-agent",
  "x-requested-with",
] as const;

const SKIP_RESPONSE_HEADERS = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "set-cookie",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

type Provider = keyof typeof HOSTS;

function isProvider(value: string): value is Provider {
  return value === "pitc" || value === "ccms";
}

/** Turn namespaced browser cookies back into the names PITC expects. */
function upstreamCookie(request: Request, provider: Provider): string | undefined {
  const prefix = COOKIE_PREFIXES[provider];
  const raw = request.headers.get("cookie");
  if (!raw) return undefined;
  const pairs = raw
    .split(";")
    .map((pair) => pair.trim())
    .filter((pair) => pair.startsWith(prefix))
    .map((pair) => pair.slice(prefix.length));
  return pairs.length ? pairs.join("; ") : undefined;
}

/** Keep upstream expiry data, but scope the cookie to this proxy path. */
function mapSetCookie(value: string, provider: Provider): string {
  const parts = value
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  const pair = parts.shift() ?? "";
  const equals = pair.indexOf("=");
  if (equals <= 0) return value;
  const name = pair.slice(0, equals).trim();
  const cookieValue = pair.slice(equals + 1).trim();
  const attrs = parts.filter((attr) => !/^(domain|path|secure|httponly|samesite)\s*/i.test(attr));
  const prefix = COOKIE_PREFIXES[provider];
  return [
    `${prefix}${name}=${cookieValue}`,
    ...attrs,
    `Path=/${provider}`,
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
  ].join("; ");
}

/** PITC redirects to absolute URLs; keep the browser inside the proxy. */
function rewriteLocation(value: string, provider: Provider): string {
  const origin = HOSTS[provider];
  try {
    const target = new URL(value, origin);
    if (target.origin === origin) {
      return `/${provider}${target.pathname}${target.search}${target.hash}`;
    }
  } catch {
    /* leave unusual redirects alone */
  }
  return value;
}

export default async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const provider = parts[0] ?? "";
  if (!isProvider(provider)) {
    return new Response("Unknown provider", { status: 404 });
  }

  const upstreamPath = parts.slice(1).join("/");
  const target = new URL(`/${upstreamPath}`, HOSTS[provider]);
  target.search = url.search;

  const headers = new Headers();
  for (const name of FORWARD_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const cookie = upstreamCookie(request, provider);
  if (cookie) headers.set("cookie", cookie);

  const init: RequestInit = { method: request.method, headers, redirect: "manual" };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = await request.arrayBuffer();
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, init);
  } catch {
    return new Response("The bill provider is unavailable.", {
      status: 502,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  const responseHeaders = new Headers();
  for (const [name, value] of upstream.headers) {
    if (!SKIP_RESPONSE_HEADERS.has(name.toLowerCase())) responseHeaders.set(name, value);
  }

  const location = upstream.headers.get("location");
  if (location) responseHeaders.set("location", rewriteLocation(location, provider));

  const headerWithCookies = upstream.headers as Headers & { getSetCookie?: () => string[] };
  const cookies = headerWithCookies.getSetCookie?.() ?? [];
  if (!cookies.length) {
    const combined = upstream.headers.get("set-cookie");
    if (combined) cookies.push(combined);
  }
  for (const cookieValue of cookies) {
    responseHeaders.append("set-cookie", mapSetCookie(cookieValue, provider));
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}
