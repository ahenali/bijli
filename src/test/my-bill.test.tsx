import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BijliApp } from "@/components/bijli/BijliApp";
import { BillFetchError } from "@/lib/bill/provider";
import { normalizeBill, type RawBill } from "@/lib/fesco";

const REFERENCE = "16132280949405";
const ccmsBill = readFileSync(resolve("src/test/fixtures/ccms-bill.json"), "utf8");

const response = (body: string | Buffer, status = 200, type = "text/html") =>
  ({
    ok: status < 400,
    status,
    url: "",
    headers: {
      entries: () => Object.entries({ "content-type": type })[Symbol.iterator](),
    },
    text: async () => (typeof body === "string" ? body : body.toString("utf8")),
    arrayBuffer: async () => {
      const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  }) as unknown as Response;

function stubCcms(overrides: { bill?: () => Response } = {}) {
  const f = vi.fn(async (url: string) => {
    if (String(url).includes("/ccms/api/details/bill")) {
      return overrides.bill?.() ?? response(ccmsBill, 200, "application/json");
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", f);
  return f;
}

const startPitcBillSessionMock = vi.fn();
vi.mock("@/lib/bill/provider", async () => {
  const actual = await vi.importActual<typeof import("@/lib/bill/provider")>("@/lib/bill/provider");
  return {
    ...actual,
    startPitcBillSession: (...args: unknown[]) => startPitcBillSessionMock(...args),
  };
});

const pending = (_u: string, init?: RequestInit) =>
  new Promise<Response>((_r, rej) =>
    init!.signal!.addEventListener("abort", () => rej(new DOMException("a", "AbortError"))),
  );

const enterRef = (v = REFERENCE) =>
  fireEvent.change(screen.getByLabelText("Reference number"), { target: { value: v } });
const show = async (v = REFERENCE) => {
  enterRef(v);
  fireEvent.click(screen.getByRole("button", { name: "Show my bill" }));
  await screen.findByTestId("bill-hero");
};
const tab = (n: string) => fireEvent.click(screen.getByRole("button", { name: n }));
const heroNum = () =>
  Number(
    screen.getByTestId("bill-hero").querySelector(".hero-total")!.textContent!.replace(/\D/g, ""),
  );

/** The app opens on Calculate; these tests live on the My bill tab (second). */
function renderApp() {
  const r = render(<BijliApp />);
  fireEvent.click(screen.getByRole("button", { name: "My bill" }));
  return r;
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 25, 12, 0));
  startPitcBillSessionMock.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("lookup form", () => {
  it("needs a 14-digit reference number; letters are stripped; pasted spaces/dashes cleaned", () => {
    renderApp();
    expect(screen.getByRole("button", { name: "My bill" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("combobox", { name: "Electricity provider" })).toHaveTextContent(
      "FESCO",
    );
    const go = screen.getByRole("button", { name: "Show my bill" });
    expect(go).toBeDisabled();
    enterRef("12ab34");
    expect(screen.getByLabelText("Reference number")).toHaveValue("1234");
    expect(go).toBeDisabled();
    enterRef("1613 228-0949405");
    expect(screen.getByLabelText("Reference number")).toHaveValue("16132280949405");
    expect(go).toBeEnabled();
  });

  it("shows 14-digit reference hint and slices input to 14 digits", () => {
    renderApp();
    expect(screen.getByTestId("id-hint")).toHaveTextContent(
      "14-digit reference number · fast CCMS lookup, no security check.",
    );
    enterRef("1130969654");
    expect(screen.getByRole("button", { name: "Show my bill" })).toBeDisabled();
    enterRef("113096965411301");
    expect(screen.getByLabelText("Reference number")).toHaveValue("11309696541130");
    expect(screen.getByRole("button", { name: "Show my bill" })).toBeEnabled();
  });

  it("uses the CCMS JSON route for a reference number", async () => {
    const f = stubCcms();
    renderApp();
    await show();
    expect(heroNum()).toBe(8406);
    expect(f.mock.calls.some(([url]) => String(url).includes("/ccms/api/details/bill"))).toBe(true);
  });

  it("Enter starts lookup", async () => {
    const f = stubCcms();
    renderApp();
    enterRef();
    fireEvent.keyDown(screen.getByLabelText("Reference number"), { key: "Enter" });
    await screen.findByTestId("bill-hero");
    expect(f).toHaveBeenCalled();
  });

  it("fills in the saved reference once the saved bill loads", async () => {
    localStorage.setItem(
      "bijli.myBill",
      JSON.stringify({ id: REFERENCE, provider: "fesco", view: null, html: null }),
    );
    renderApp();
    await waitFor(() => expect(screen.getByLabelText("Reference number")).toHaveValue(REFERENCE));
  });
});

describe("the explained bill", () => {
  beforeEach(() => {
    stubCcms();
  });

  it("shows hero and summary from CCMS data", async () => {
    renderApp();
    await show();
    await waitFor(() => expect(heroNum()).toBe(8406));
    expect(screen.getByTestId("due-pill")).toBeInTheDocument();
    expect(screen.getByTestId("in-short")).toBeInTheDocument();
  });

  it("shows how the total adds up", async () => {
    renderApp();
    await show();
    const adds = screen.getByTestId("adds-up");
    expect(adds).toHaveTextContent("Total to pay");
    expect(adds).toHaveTextContent("Rs 8,406");
  });

  it("opens manual CAPTCHA dialog for official bill and shows bill after submit", async () => {
    const html =
      '<!doctype html><html><body><div class="a4-container maincontent">OFFICIAL</div></body></html>';
    startPitcBillSessionMock.mockResolvedValue({
      captchaDataUrl: "data:image/png;base64,abc",
      refresh: vi.fn(async () => "data:image/png;base64,def"),
      submit: vi.fn(async () => ({
        success: true,
        cached: false,
        fetched_at: new Date().toISOString(),
        source: "https://bill.pitc.com.pk/fescobill",
        company: "fesco",
        queried_with: { consumer_id: null, reference_no: REFERENCE },
        bills: [],
        bill_html: html,
      })),
    });
    renderApp();
    await show();
    fireEvent.click(screen.getByRole("button", { name: "View bill" }));
    expect(await screen.findByRole("dialog", { name: "Security check" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Code from image"), {
      target: { value: " abc-123!@#456789" },
    });
    expect(screen.getByLabelText("Code from image")).toHaveValue("abc123");
    fireEvent.click(screen.getByRole("button", { name: "View official bill" }));
    await waitFor(() =>
      expect(screen.getByTitle("FESCO official bill")).toHaveAttribute(
        "srcdoc",
        expect.stringContaining("OFFICIAL"),
      ),
    );
  });

  it("treats a rejected CAPTCHA as a code mismatch, not a provider outage", async () => {
    const refresh = vi.fn(async () => "data:image/png;base64,def");
    startPitcBillSessionMock.mockResolvedValue({
      captchaDataUrl: "data:image/png;base64,abc",
      refresh,
      submit: vi.fn(async () => {
        throw new BillFetchError("blocked", "Invalid CAPTCHA code.", 422);
      }),
    });
    renderApp();
    await show();
    fireEvent.click(screen.getByRole("button", { name: "View bill" }));
    await screen.findByRole("dialog", { name: "Security check" });
    fireEvent.change(screen.getByLabelText("Code from image"), {
      target: { value: "ABC123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "View official bill" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That code didn't match");
    expect(screen.queryByText(/website is down or slow/i)).not.toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps name and address hidden until Account details is opened", async () => {
    renderApp();
    await show();
    expect(screen.queryByText(/FAIZ MUHAMMAD/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Account details/ }));
    expect(await screen.findByText(/FAIZ MUHAMMAD/i)).toBeInTheDocument();
  });
});

describe("errors, loading, refresh", () => {
  it("shows a friendly error when CCMS lookup fails", async () => {
    stubCcms({
      bill: () =>
        response(
          JSON.stringify({ status: "error", message: "No bill record found." }),
          200,
          "application/json",
        ),
    });
    renderApp();
    enterRef();
    fireEvent.click(screen.getByRole("button", { name: "Show my bill" }));
    const box = await screen.findByTestId("bill-error");
    expect(box).toHaveTextContent("No current bill found");
  });

  it("shows progress and can be cancelled", async () => {
    vi.stubGlobal("fetch", pending);
    renderApp();
    enterRef();
    fireEvent.click(screen.getByRole("button", { name: "Show my bill" }));
    expect(await screen.findByTestId("loading")).toHaveTextContent("Contacting your provider");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByTestId("loading")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Reference number")).toHaveValue(REFERENCE);
    expect(screen.queryByTestId("bill-error")).not.toBeInTheDocument();
  });

  it("a failed refresh keeps the saved bill on screen", async () => {
    let n = 0;
    stubCcms({
      bill: () =>
        ++n === 1
          ? response(ccmsBill, 200, "application/json")
          : response("Provider exploded", 500, "text/plain"),
    });
    renderApp();
    await show();
    fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Couldn't refresh/));
    expect(screen.getByTestId("bill-hero")).toBeInTheDocument();
    expect(screen.queryByTestId("bill-error")).not.toBeInTheDocument();
  });
});

describe("saved bill", () => {
  it("survives a reload without another network call", async () => {
    const f = stubCcms();
    const { unmount } = renderApp();
    await show();
    const calls = f.mock.calls.length;
    unmount();
    renderApp();
    await screen.findByTestId("bill-hero");
    expect(f).toHaveBeenCalledTimes(calls);
    expect(screen.getByTestId("fetched-at")).toHaveTextContent(/Updated/);
  });

  it("Remove saved bill clears it, and Undo brings it back", async () => {
    stubCcms();
    renderApp();
    await show();
    fireEvent.click(screen.getByRole("button", { name: /Remove saved bill/ }));
    expect(screen.queryByTestId("bill-hero")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show my bill" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await screen.findByTestId("bill-hero");
  });

  it("share summary copies text without name or address", async () => {
    stubCcms();
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText }, share: undefined });
    renderApp();
    await show();
    fireEvent.click(screen.getByRole("button", { name: /Share summary/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(text).toContain("Rs 8,406");
    expect(text).not.toMatch(/FAIZ MUHAMMAD|KOT M\. AFZAL/i);
  });
});

describe("hand-off to the calculator", () => {
  it("fills calculator from the fetched bill", async () => {
    stubCcms();
    renderApp();
    await show();
    const hero = screen.getByTestId("bill-hero");
    const button = screen.getByRole("button", { name: "Try changes in the calculator" });
    expect(button.parentElement).toBe(hero.parentElement);
    expect(hero.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(
      0,
    );
    fireEvent.click(button);
    expect(await screen.findByLabelText("Units used (kWh)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Calculate" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});

describe("tabs", () => {
  it("has five tabs with Calculate first and My bill second", () => {
    render(<BijliApp />);
    const names = within(screen.getByRole("navigation", { name: "Sections" }))
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(names).toEqual(["Calculate", "My bill", "Meter", "Devices", "History"]);
    expect(screen.getByRole("button", { name: "Calculate" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});
