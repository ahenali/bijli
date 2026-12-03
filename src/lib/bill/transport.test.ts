import { afterEach, describe, expect, it, vi } from "vitest";
import { httpRequest } from "./transport";

type FakeInit = { method?: string; body?: string; headers?: Record<string, string> };

const fakeResponse = (
  body: string,
  { status = 200, headers = {} as Record<string, string>, url = "" } = {},
) =>
  ({
    status,
    url,
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
      entries: () => Object.entries(headers)[Symbol.iterator](),
    },
    text: async () => body,
  }) as unknown as Response;

const stubFetch = (responses: Response[]) => {
  const f = vi.fn(async () => responses.shift() ?? fakeResponse(""));
  vi.stubGlobal("fetch", f);
  return f;
};

afterEach(() => vi.unstubAllGlobals());

describe("bill transport redirects", () => {
  it("maps a provider-relative redirect back through the proxy and follows it as a GET", async () => {
    const f = stubFetch([
      fakeResponse("", {
        status: 302,
        headers: { location: "/lescobill/general?refno=06115410477800" },
      }),
      fakeResponse('<div class="a4-container">OFFICIAL</div>', { url: "/pitc/lescobill/general" }),
    ]);

    const result = await httpRequest("https://bill.pitc.com.pk/lescobill", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "captchaInput=ABC123",
    });

    expect(result.status).toBe(200);
    expect(result.text).toContain("a4-container");
    expect(f).toHaveBeenCalledTimes(2);

    const second = f.mock.calls[1] as unknown as [string, FakeInit];
    expect(String(second[0])).toBe("/pitc/lescobill/general?refno=06115410477800");
    expect(second[1].method).toBe("GET");
    expect(second[1].body).toBeUndefined();
    expect(second[1].headers?.["Content-Type"]).toBeUndefined();
  });

  it("follows a dev-proxy redirect that is already prefixed with /pitc", async () => {
    const f = stubFetch([
      fakeResponse("", {
        status: 302,
        headers: { location: "/pitc/lescobill/general?refno=06115410477800" },
      }),
      fakeResponse("bill"),
    ]);

    const result = await httpRequest("https://bill.pitc.com.pk/lescobill", { method: "POST" });

    expect(result.status).toBe(200);
    const second = f.mock.calls[1] as unknown as [string];
    expect(String(second[0])).toBe("/pitc/lescobill/general?refno=06115410477800");
  });

  it("keeps the POST body on a 307 redirect", async () => {
    const f = stubFetch([
      fakeResponse("", {
        status: 307,
        headers: { location: "https://bill.pitc.com.pk/lescobill/next" },
      }),
      fakeResponse("ok"),
    ]);

    await httpRequest("https://bill.pitc.com.pk/lescobill", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "payload",
    });

    const second = f.mock.calls[1] as unknown as [string, FakeInit];
    expect(second[1].method).toBe("POST");
    expect(second[1].body).toBe("payload");
    expect(second[1].headers?.["Content-Type"]).toBe("text/plain");
  });
});
