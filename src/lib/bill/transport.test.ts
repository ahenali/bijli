import { afterEach, describe, expect, it, vi } from "vitest";
import { httpRequest } from "./transport";

type FakeInit = { method?: string; body?: string; headers?: Record<string, string> };

const fakeResponse = (
  body: string,
  { status = 200, headers = {} as Record<string, string>, url = "", redirected = false } = {},
) =>
  ({
    status,
    url,
    redirected,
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
  it("replays a provider-relative redirect through the proxy as a GET", async () => {
    const f = stubFetch([
      fakeResponse("", {
        status: 404,
        url: "https://bijli-bijli.vercel.app/lescobill/general?refno=06115410477800",
        redirected: true,
      }),
      fakeResponse('<div class="a4-container">OFFICIAL</div>', {
        url: "https://bijli-bijli.vercel.app/pitc/lescobill/general?refno=06115410477800",
      }),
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

  it("leaves a redirect that already stays inside the proxy alone", async () => {
    const f = stubFetch([
      fakeResponse("bill", {
        url: "https://bijli-bijli.vercel.app/pitc/lescobill/general?refno=06115410477800",
        redirected: true,
      }),
    ]);

    const result = await httpRequest("https://bill.pitc.com.pk/lescobill", { method: "POST" });

    expect(result.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("does not rewrite redirects for hosts that are not proxied", async () => {
    const f = stubFetch([
      fakeResponse("json", {
        url: "https://example.com/elsewhere",
        redirected: true,
      }),
    ]);

    const result = await httpRequest("https://example.com/api");

    expect(result.status).toBe(200);
    expect(result.text).toBe("json");
    expect(f).toHaveBeenCalledTimes(1);
  });
});
