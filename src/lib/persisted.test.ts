import { describe, expect, it } from "vitest";
import example from "../test/fixtures/example-bill.json";
import { normalizeBill, type RawBill } from "./fesco";
import {
  sanitizeBill,
  sanitizeDevices,
  sanitizeHistory,
  sanitizeMeter,
  sanitizeSavedBill,
} from "./persisted";

describe("stored data is re-shaped before use", () => {
  it("clamps a bill and repairs impossible modes and splits", () => {
    const bill = sanitizeBill({
      units: "999999999999",
      gst: "250",
      split: 999,
      mode: "nonsense",
      consumer: "protected",
    });
    expect(bill.units).toBe("1000000");
    expect(bill.gst).toBe("100");
    expect(bill.split).toBe(20);
    expect(bill.mode).toBe("flat");
    expect(bill.consumer).toBe("protected");
  });

  it("falls back when a bill is not an object at all", () => {
    expect(sanitizeBill(null).units).toBe("250");
    expect(sanitizeMeter("nope")).toEqual({
      last: "",
      today: "",
      lastDate: "",
      todayDate: "",
    });
  });

  it("drops malformed meter readings and dates", () => {
    expect(
      sanitizeMeter({
        last: "999999999",
        today: "12.5",
        lastDate: "2026-01-01",
        todayDate: "not a date",
      }),
    ).toEqual({
      last: "9999999",
      today: "12.5",
      lastDate: "2026-01-01",
      todayDate: "",
    });
  });

  it("drops null appliances and caps watts and hours", () => {
    const list = sanitizeDevices([
      null,
      { name: "No id" },
      { id: "a", name: "Fan", watts: "999999", hours: "30" },
      { id: "b", name: "TV", watts: "100", hours: "5" },
    ]);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ id: "a", name: "Fan", watts: "100000", hours: "24" });
  });

  it("drops malformed history and caps the list", () => {
    const list = sanitizeHistory([
      null,
      { id: "bad", date: "not a date" },
      ...Array.from({ length: 40 }, (_, i) => ({
        id: `h${i}`,
        date: "2026-11-25T12:00:00.000Z",
        units: 100,
        rate: 30,
        total: 3000,
      })),
    ]);
    expect(list).toHaveLength(30);
    expect(list[0]).toMatchObject({ id: "h0", units: 100 });
  });

  it("accepts a view the app itself produced, but rejects a broken one", () => {
    const view = normalizeBill(example.bills[0] as unknown as RawBill);
    const saved = sanitizeSavedBill({
      id: "06115410477800",
      provider: "fesco",
      view,
      html: "<html>official</html>",
    });
    expect(saved.view).not.toBeNull();
    expect(saved.html).toBe("<html>official</html>");
    expect(saved.provider).toBe("fesco");

    expect(
      sanitizeSavedBill({
        id: "06115410477800",
        provider: "not-a-disco",
        view: { money: {} },
        html: "x".repeat(2_000_001),
      }),
    ).toEqual({ id: "06115410477800", provider: "fesco", view: null, html: null });
  });
});
