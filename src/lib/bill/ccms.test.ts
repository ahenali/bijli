import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeBill } from "@/lib/fesco";
import { fetchCcmsBill } from "./ccms";
import { BillFetchError } from "./errors";

const fixture = readFileSync(resolve("src/test/fixtures/ccms-bill.json"), "utf8");
const REFERENCE = "16132280949405";

const response = (body: string, status = 200) =>
  ({
    ok: status < 400,
    status,
    url: "",
    headers: { entries: () => Object.entries({})[Symbol.iterator]() },
    text: async () => body,
  }) as unknown as Response;

const stubFetch = (handler: (url: string) => Response) => {
  const f = vi.fn(async (url: string) => handler(String(url)));
  vi.stubGlobal("fetch", f);
  return f;
};

afterEach(() => vi.unstubAllGlobals());

describe("CCMS reference lookup", () => {
  it("uses one JSON call, with no CAPTCHA, and maps the bill into the app's model", async () => {
    const f = stubFetch((url) => {
      if (url.includes("/api/details/bill")) return response(fixture);
      throw new Error(`Unexpected request: ${url}`);
    });

    const payload = await fetchCcmsBill({
      reference: REFERENCE,
      company: "fesco",
      includeHtml: true,
    });

    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0]![0])).toBe(
      `/ccms/api/details/bill?reference=${REFERENCE}`,
    );
    expect(payload.queried_with).toEqual({ consumer_id: null, reference_no: REFERENCE });

    const view = normalizeBill(payload.bills[0]!, { company: "fesco" });
    expect(view.name).toBe("Faiz Muhammad");
    expect(view.consumerId).toBe("1131501911");
    expect(view.referenceNo).toBe(REFERENCE);
    expect(view.month).toBe("Nov 26");
    expect(view.dueDate).toBe("7 DEC 26");
    expect(view.units.used).toBe(192);
    expect(view.money.current).toBe(3620);
    expect(view.money.arrears).toBe(4241);
    expect(view.money.fpa).toBe(544.34);
    expect(view.money.total).toBe(8406);
    expect(view.history).toHaveLength(12);
    expect(view.rateLines).toEqual([
      { rate: 13.01, units: 92 },
      { rate: 10.54, units: 100 },
    ]);
    expect(view.calculator).not.toBeNull();
    expect(payload.bill_html).toContain("bijli-official-bills");
  });

  it("fills a missing name with a single extra user call", async () => {
    const withoutName = JSON.parse(fixture) as Record<string, unknown>;
    const payloadBill = withoutName["bill"] as Record<string, unknown>;
    const basic = payloadBill["basicInfo"] as Record<string, unknown>;
    basic["consumerName"] = "";
    const f = stubFetch((url) => {
      if (url.includes("/api/details/user")) {
        return response(
          JSON.stringify({
            message: "Success",
            user: { NAME: "Test Name", ADDR1: "Test Town" },
          }),
        );
      }
      return response(JSON.stringify(withoutName));
    });

    const payload = await fetchCcmsBill({ reference: REFERENCE, company: "fesco" });
    expect(f).toHaveBeenCalledTimes(2);
    expect(normalizeBill(payload.bills[0]!).name).toBe("Test Name");
  });

  it("retries once after a rate-limit response", async () => {
    let call = 0;
    const f = stubFetch(() => {
      call += 1;
      return call === 1
        ? response('{"message":"Too Many Attempts."}', 429)
        : response(fixture);
    });

    const payload = await fetchCcmsBill({ reference: REFERENCE, company: "fesco" });
    expect(f).toHaveBeenCalledTimes(2);
    expect(payload.bills[0]?.consumer_id).toBe("1131501911");
  });

  it("turns a rejected reference into an invalid error", async () => {
    stubFetch(() => response('{"message":"Unprocessable"}', 422));
    await expect(
      fetchCcmsBill({ reference: REFERENCE, company: "fesco" }),
    ).rejects.toMatchObject({ kind: "invalid" } satisfies Partial<BillFetchError>);
  });

  it("rejects anything that is not a 14-digit reference", async () => {
    const f = stubFetch(() => response(fixture));
    await expect(
      fetchCcmsBill({ reference: "1130969654", company: "fesco" }),
    ).rejects.toMatchObject({ kind: "invalid" } satisfies Partial<BillFetchError>);
    expect(f).not.toHaveBeenCalled();
  });
});
