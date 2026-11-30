import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import example from "@/test/fixtures/example-bill.json";
import { normalizeBill, type RawBill } from "@/lib/fesco";
import { extractBillHtml, parseBillPage } from "./parse";

const fixture = (name: string) => readFileSync(resolve("src/test/fixtures", name), "utf8");

describe("on-device PITC parser", () => {
  it("reads the printed bill exactly like the server parser did", () => {
    const parsed = parseBillPage(fixture("fesco-bill.html"));
    expect(parsed.bills).toHaveLength(1);
    const fromHtml = normalizeBill(parsed.bills[0]!, { fetchedAt: "2026-11-25T12:00:00Z" });
    const fromJson = normalizeBill(example.bills[0] as unknown as RawBill, {
      fetchedAt: "2026-11-25T12:00:00Z",
    });
    expect(fromHtml).toEqual(fromJson);
  });
});

describe("provider bill HTML", () => {
  it("keeps only complete bill sheets and provider styles", () => {
    const real = extractBillHtml(fixture("fesco-bill.html"), "https://bill.pitc.com.pk/fescobill");
    expect(real).toContain("gbill-design.css");
    expect(real).toContain("bill-fonts/fonts.css");
    expect(real).toContain('<meta charset="utf-8">');
    const page = `<!doctype html>
      <html>
        <head>
          <link rel="stylesheet" href="/assets/bill.css">
          <style>.a4-container { font-family: Arial; }</style>
        </head>
        <body>
          <header>Portal navigation</header>
          <form>Search Your Electricity Bill</form>
          <noscript>You must have JavaScript enabled.</noscript>
          <script>window.providerCode = "ignored";</script>
          <main class="gbn-app-shell">
            <header>Provider-specific shell style</header>
            <div class="a4-container maincontent" id="bill" onload="alert('ignored')">
              <img src="/assets/provider-logo.png" alt="Provider">
              Electricity bill
            </div>
            <div class="a4-container maincontent" id="bill-copy">Second bill page</div>
          </main>
        </body>
      </html>`;

    const bill = extractBillHtml(page, "https://bill.pitc.com.pk/fescobill");
    expect(bill).toContain('<base href="https://bill.pitc.com.pk/fescobill">');
    expect(bill).toContain('href="/assets/bill.css"');
    expect(bill).toContain('src="/assets/provider-logo.png"');
    expect(bill).toContain('class="gbn-app-shell"');
    expect(bill).toContain('id="bill"');
    expect(bill).toContain('id="bill-copy"');
    expect(bill).toContain('id="bijli-bill-layout"');
    expect(bill).toContain("width: max-content;");
    expect(bill).not.toContain("Portal navigation");
    expect(bill).not.toContain("Provider-specific shell style");
    expect(bill).not.toContain("Search Your Electricity Bill");
    expect(bill).not.toContain("You must have JavaScript enabled.");
    expect(bill).not.toContain("<script");
    expect(bill).not.toContain("<noscript");
    expect(bill).not.toContain("onload=");
  });

  it("rejects a provider response with no printable bill sheet", () => {
    expect(() => extractBillHtml("<html><body><form>Search</form></body></html>")).toThrow(
      "The provider response did not contain a printable bill.",
    );
  });
});
