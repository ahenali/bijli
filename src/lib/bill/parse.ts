/**
 * Read PITC's bill page into clean JSON — on the phone, with the browser's own
 * HTML parser.
 *
 * This mirrors the shipped server parser line for line: providers leave amounts
 * as strings ("6263/1", "39705 CR"), omit fields, and print 12 months of
 * history, so every read is defensive and a gap only means less is shown.
 */
import type { RawBill } from "@/lib/fesco";
import { Q, closestClass, parseHtml, q, serializeDocument } from "./dom";

export type ParsedPage = {
  bills: RawBill[];
  tax_certificate: { available: boolean; note: string | null; links?: string[]; text?: string };
  meter_snaps_meta: Record<string, string>;
};

function clean(text: string | null | undefined): string {
  if (text == null) return "";
  return String(text).replace(/\s+/g, " ").trim();
}

function num(text: string | null | undefined): number | null {
  const value = clean(text).replace(/,/g, "");
  if (value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function omitInternal(section: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(section || {})) {
    if (!key.startsWith("_")) out[key] = value;
  }
  return out;
}

function parseStructuredBlock(text: string): Record<string, Record<string, unknown>> {
  const sections: Record<string, Record<string, unknown>> = {};
  let current = "_preamble";

  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = line.match(/^-----\s*(.*?)\s*(?:=\s*([\d.]+))?\s*-----$/);
    if (match) {
      current = match[1]!.trim().toLowerCase().replace(/\s+/g, "_");
      sections[current] = {};
      if (match[2]) sections[current]!["_total"] = Number.parseFloat(match[2]);
      continue;
    }
    if (line.includes(":")) {
      const index = line.indexOf(":");
      let key = clean(line.slice(0, index))
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      if (key === "f_c_sur") key = "fc_sur";
      if (!sections[current]) sections[current] = {};
      sections[current]![key] = clean(line.slice(index + 1));
    } else if (line) {
      if (!sections[current]) sections[current] = {};
      const section = sections[current]!;
      if (!section["_lines"]) section["_lines"] = [];
      (section["_lines"] as string[]).push(line);
    }
  }
  return sections;
}

function labelValuePairs(container: Q): Record<string, string | string[]> {
  const pairs: Record<string, string[]> = {};
  container.find(".label-row .en-lbl").each((_, label) => {
    const labelText = clean(label.textContent);
    const valueCell = new Q(label).parent().nextAll(".val-space").first();
    if (valueCell.length) {
      if (!pairs[labelText]) pairs[labelText] = [];
      pairs[labelText]!.push(clean(valueCell.text()));
    }
  });
  const out: Record<string, string | string[]> = {};
  for (const [key, values] of Object.entries(pairs)) {
    out[key] = values.length === 1 ? values[0]! : values;
  }
  return out;
}

function parseChargesBreakdown(
  container: Q,
): Record<string, { amount: number | null; amount_text: string; percentage?: string }> {
  const out: Record<string, { amount: number | null; amount_text: string; percentage?: string }> =
    {};
  container.find(".charges-bd-row").each((_, row) => {
    const qrow = new Q(row);
    const label = qrow.find(".charges-bd-en").first();
    const value = qrow.find(".charges-bd-val").first();
    const pct = qrow.find(".charges-bd-pct").first();
    if (!label.length || !value.length) return;
    const entry: { amount: number | null; amount_text: string; percentage?: string } = {
      amount: num(value.text()),
      amount_text: clean(value.text()),
    };
    if (pct.length) entry.percentage = clean(pct.text());
    out[clean(label.text())] = entry;
  });
  return out;
}

function parseHistory(container: Q): NonNullable<RawBill["bill_history"]> {
  const history: NonNullable<RawBill["bill_history"]> = [];
  container.find(".history-row").each((_, row) => {
    const qrow = new Q(row);
    const cells = qrow
      .find(".history-cell")
      .toArray()
      .map((cell) => clean(cell.textContent));
    const pill = qrow.find(".history-status-pill").first();
    let status = "";
    if (pill.length) {
      status = (pill.attr("class") ?? "")
        .split(/\s+/)
        .map((cls) => cls.replace("history-status-pill", "").trim())
        .filter(Boolean)
        .join(" ");
    }
    if (cells.length >= 5) {
      history.push({
        month: cells[0],
        status: status || null,
        units: num(cells[2]),
        bill: num(cells[3]),
        payment: num(cells[4]),
      } as NonNullable<RawBill["bill_history"]>[number] & { status: string | null });
    }
  });
  return history;
}

const DATE_KEY_MAP: Record<string, string> = {
  "BILL MONTH": "bill_month",
  "READING DATE": "reading_date",
  "ISSUE DATE": "issue_date",
  "DUE DATE": "due_date",
};

function parseDatesAndPayable(container: Q): {
  dates: NonNullable<RawBill["dates"]>;
  payable: NonNullable<RawBill["payable"]>;
} {
  const dates: Record<string, string> = {};
  container.find(".right-panel-en").each((_, element) => {
    const label = clean(element.textContent)
      .replace(/^[\u26a0\s]+/, "")
      .trim();
    if (!label) return;
    const block = closestClass(element, /right-(section|grid)-cell/);
    if (!block) return;
    let value = new Q(block).find(".right-main-val").first();
    if (!value.length) value = new Q(block).find(".right-panel-date-val").first();
    if (value.length) {
      const key = DATE_KEY_MAP[label] ?? label.toLowerCase().replace(/\s+/g, "_");
      dates[key] = clean(value.text());
    }
  });

  const payable: NonNullable<RawBill["payable"]> = {};
  const card = container.find(".payable-card").first();
  if (card.length) {
    const amount = card.find(".payable-card-amount").first();
    if (amount.length) {
      payable.within_due_date = { amount: num(amount.text()), amount_text: clean(amount.text()) };
    }
  }

  const afterDue: NonNullable<NonNullable<RawBill["payable"]>["after_due_date"]> = [];
  container.find(".lp-surcharge-data-col").each((_, column) => {
    const qcolumn = new Q(column);
    const surcharge = qcolumn.find(".lp-surcharge-top-val").first();
    const block = qcolumn.find(".lp-surcharge-bottom-block").first();
    if (!block.length) return;
    const period = block.find(".lp-surcharge-period").first();
    const amount = block.find(".lp-surcharge-bottom-val").first();
    afterDue.push({
      period: period.length ? clean(period.text()) : null,
      amount: amount.length ? num(amount.text()) : null,
      late_payment_surcharge: surcharge.length ? num(surcharge.text()) : null,
    });
  });
  if (afterDue.length) payable.after_due_date = afterDue;

  return { dates: dates as NonNullable<RawBill["dates"]>, payable };
}

function parseMeterSnapsMeta(doc: Document): Record<string, string> {
  const grid = doc.querySelector("[data-meter-snaps]") ?? doc.querySelector(".meter-snaps-grid");
  const meta: Record<string, string> = {};
  if (grid) {
    for (const key of grid.getAttributeNames()) {
      if (key.startsWith("data-")) {
        const value = clean(grid.getAttribute(key));
        if (value) meta[key.replace(/^data-/, "").replace(/-/g, "_")] = value;
      }
    }
  }
  return meta;
}

export function parseBillPage(pageHtml: string): ParsedPage {
  const doc = parseHtml(pageHtml);
  doc.querySelectorAll("script, style").forEach((node) => node.remove());

  const snapsMeta = parseMeterSnapsMeta(doc);
  const bills: RawBill[] = [];

  for (const element of Array.from(doc.querySelectorAll("div.a4-container.maincontent"))) {
    const container = new Q(element);
    const bill: RawBill = {};

    // Machine-readable block (the old bill "PDF" text).
    const textarea = container.find('textarea[id^="charges_qr_text_"]').first();
    let structuredText = "";
    if (textarea.length) {
      structuredText = (textarea.get(0)?.textContent ?? "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .join("\n");
    }
    const structured = textarea.length
      ? parseStructuredBlock(textarea.get(0)?.textContent ?? "")
      : {};
    const consumer = (structured["consumer_details"] ?? {}) as Record<string, string>;
    const energy = (structured["energy_details"] ?? {}) as Record<string, string>;
    const taxes = (structured["taxes"] ?? {}) as Record<string, string>;
    const fpa = (structured["fpa_details"] ?? {}) as Record<string, string>;
    const calc = structured["bill_calc"] ?? {};

    const lv = labelValuePairs(container);
    const nameAddress = (lv["NAME & ADDRESS"] as string) || "";

    bill.reference_number = String(lv["REFERENCE NO"] ?? consumer["ref_no"] ?? "").replace(
      /\s+/g,
      "",
    );
    bill.consumer_id = clean((lv["CONSUMER ID"] ?? consumer["consumer_id"] ?? "") as string);

    let name = "";
    let address = "";
    if (nameAddress) {
      const comma = nameAddress.indexOf(",");
      if (comma === -1) name = nameAddress.trim();
      else {
        name = nameAddress.slice(0, comma).trim();
        address = nameAddress.slice(comma + 1).trim();
      }
    }

    bill.name = name;
    bill.address = address;
    bill.division = {
      name: consumer["division_name"] ?? null,
      code: snapsMeta["division"] ?? null,
    };
    bill.sub_division =
      (consumer["subdivision_name"] as string) || (lv["SUB DIVISION"] as string) || null;
    bill.transformer = (lv["TRANSFORMER"] as string) ?? null;
    bill.feeder = (lv["FEEDER"] as string) ?? null;
    bill.category = (lv["CATEGORY"] as string) ?? null;
    bill.meter_status = (lv["STATUS"] as string) ?? null;
    bill.tariff = {
      category: (lv["TARIFF CATEGORY"] as string) ?? null,
      code: (lv["TARIFF"] as string) ?? null,
      sanctioned_load_kw: num(
        (lv["SAN LOAD"] !== undefined ? lv["SAN LOAD"] : consumer["san_load"]) as string,
      ),
    };
    bill.connection_date = consumer["conn_date"] ?? null;
    bill.old_reference_number = consumer["old_ref"] ?? null;
    bill.ntn = consumer["ntn_no"] ?? null;
    bill.strn = consumer["strn_no"] ?? null;
    bill.current_mdi = (lv["CURR MDI"] as string) || null;

    bill.meter = {
      number: (lv["METER NO"] as string) ?? null,
      multiplying_factor: num(lv["MF"] as string),
      previous_reading: num(lv["PREVIOUS READING"] as string),
      present_reading: num(lv["PRESENT READING"] as string),
      units_consumed: num((lv["UNITS"] !== undefined ? lv["UNITS"] : energy["units"]) as string),
      billed_units: num(energy["units"] as string),
    };

    bill.charges_breakdown = parseChargesBreakdown(container);
    bill.charges_detail = {
      energy: omitInternal(energy),
      taxes: omitInternal(taxes),
      fpa: omitInternal(fpa),
      energy_total: (energy["_total"] as unknown as number) ?? null,
      taxes_total: (taxes["_total"] as unknown as number) ?? null,
      fpa_total: (fpa["_total"] as unknown as number) ?? null,
    };
    bill.rate_calculation = (calc["_lines"] as string[]) ?? [];

    const { dates, payable } = parseDatesAndPayable(container);
    bill.dates = dates;
    bill.payable = payable;
    bill.bill_history = parseHistory(container);

    const qr = container.find('textarea[id^="header_qr_text_"]').first();
    const subsidy = container.find('textarea[id^="subsidy_qr_text_"]').first();
    const caption = container.find(".barcode-caption").first();
    bill.raast_qr_payload = qr.length ? clean(qr.text()) : null;
    bill.subsidy_check_url = subsidy.length ? clean(subsidy.text()) : null;
    bill.barcode_caption = caption.length ? clean(caption.text()) : null;
    bill.bill_text = structuredText;

    bills.push(bill);
  }

  // Tax certificate tab (page-level).
  const taxCertificate: ParsedPage["tax_certificate"] = { available: false, note: null };
  const tabs = q(".tab-content", doc);
  if (tabs.length > 1) {
    const taxTab = tabs.eq(1);
    const empty = taxTab.find(".tax-cert-empty").first();
    if (empty.length) {
      taxCertificate.note = clean(taxTab.find(".tax-cert-empty__text").first().text());
    } else {
      taxCertificate.available = true;
      const links: string[] = [];
      taxTab.find("a[href]").each((_, anchor) => links.push(clean(anchor.getAttribute("href"))));
      taxTab.find("iframe").each((_, frame) => links.push(clean(frame.getAttribute("src"))));
      taxCertificate.links = links;
      taxCertificate.text = clean(taxTab.text());
    }
  }

  return { bills, tax_certificate: taxCertificate, meter_snaps_meta: snapsMeta };
}

const BILL_LAYOUT_CSS = `
    html, body {
      width: 100% !important;
      height: auto !important;
      min-height: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
      overflow: auto !important;
      background: #fff !important;
    }
    .gbn-app-shell {
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      overflow: visible !important;
    }
    #bijli-official-bills {
      box-sizing: border-box;
      display: flex;
      width: max-content;
      min-width: 100%;
      flex-direction: column;
      align-items: flex-start;
      gap: 16px;
      padding: 12px;
    }
    #bijli-official-bills > .a4-container.maincontent {
      box-sizing: border-box !important;
      height: auto !important;
      min-height: 297mm;
      max-height: none !important;
      overflow: visible !important;
      flex: 0 0 auto;
      margin: 0 auto !important;
    }
    @media print {
      #bijli-official-bills { display: block; padding: 0; }
      #bijli-official-bills > .a4-container.maincontent {
        break-after: page;
        page-break-after: always;
      }
    }
  `;

/** Reduce a provider page to just its printable bill sheets, keeping its styles. */
export function extractBillHtml(pageHtml: string, sourceUrl?: string): string {
  const doc = parseHtml(pageHtml);

  // PITC's <noscript> sits inside <head>, which makes browsers close the head
  // early: the stylesheet links end up at the top of <body>. Collect them
  // first and put them back in the extracted head.
  const providerStyles = Array.from(doc.querySelectorAll('link[rel~="stylesheet"], style'));

  doc.querySelectorAll("script").forEach((node) => node.remove());
  doc.querySelectorAll("noscript").forEach((node) => node.remove());
  doc.querySelectorAll("base").forEach((node) => node.remove());
  doc.querySelectorAll("iframe, object, embed").forEach((node) => node.remove());
  doc.querySelectorAll("*").forEach((element) => {
    for (const name of element.getAttributeNames()) {
      if (name.toLowerCase().startsWith("on")) element.removeAttribute(name);
    }
  });

  const billPages = Array.from(doc.querySelectorAll("div.a4-container.maincontent"));
  if (!billPages.length) {
    throw new Error("The provider response did not contain a printable bill.");
  }

  for (const node of providerStyles) node.remove();
  doc.querySelectorAll("meta[charset]").forEach((node) => node.remove());

  const main = doc.createElement("main");
  main.id = "bijli-official-bills";
  for (const page of billPages) main.append(page.cloneNode(true));

  const appShell = doc.querySelector(".gbn-app-shell");
  const root = appShell ? (appShell.cloneNode(false) as Element) : main;
  if (appShell) root.append(main);
  doc.body.replaceChildren(root);

  const head = doc.head;
  const charset = doc.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  head.prepend(charset);
  if (sourceUrl) {
    const base = doc.createElement("base");
    base.setAttribute("href", sourceUrl);
    head.prepend(base);
  }
  // Provider styles, then the app's print overrides (last so they win).
  for (const node of providerStyles) head.append(node);
  if (!head.querySelector('meta[name="viewport"]')) {
    const viewport = doc.createElement("meta");
    viewport.setAttribute("name", "viewport");
    viewport.setAttribute("content", "width=device-width, initial-scale=1");
    head.append(viewport);
  }
  const style = doc.createElement("style");
  style.id = "bijli-bill-layout";
  style.textContent = BILL_LAYOUT_CSS;
  head.append(style);

  return serializeDocument(doc);
}
