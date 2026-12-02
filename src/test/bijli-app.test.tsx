import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BijliApp } from "@/components/bijli/BijliApp";

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp, role: "button" | "radio" = "button") =>
  fireEvent.click(screen.getByRole(role, { name }));
const hero = () => document.querySelector(".hero-total") as HTMLElement;
const save = () => fireEvent.click(document.querySelector(".btn-primary")!); // its label flips to "Saved" for a moment
const heroNum = () => Number(hero().textContent!.replace(/\D/g, ""));
const tab = (n: string) => fireEvent.click(screen.getByRole("button", { name: n }));

/** The app opens on "My bill"; most of these tests exercise the calculator. */
function renderApp() {
  const r = render(<BijliApp />);
  fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
  return r;
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function enterFeb26() {
  click("Net metering", "radio");
  type("Import off-peak (kWh)", "733");
  type("Import peak (kWh)", "257");
  type("Export off-peak (kWh)", "373");
  type("Export peak (kWh)", "0");
  type("FC surcharge (Rs/unit)", "3.23");
  type("QTA (Rs/unit)", "0.3298");
  type("Income tax (Rs)", "2675");
  type("Sanctioned load (kW)", "5");
  type("Fixed charge (Rs/kW)", "200");
  type("TV fee / other (Rs)", "0");
  type("Previous balance (Rs)", "39705");
  click(/Credit/, "radio");
}

describe("real bills through the UI", () => {
  it("Feb 26: Rs 38,346 current bill, Rs 1,359 CR, nothing to pay", async () => {
    renderApp();
    enterFeb26();
    await screen.findByText(/38,346/, { selector: ".hero-total" });
    expect(screen.getByTestId("hero-payable")).toHaveTextContent(/Nothing to pay.*1,359/);
    const summary = screen.getByTestId("net-summary");
    expect(summary).toHaveTextContent("360");
    expect(summary).toHaveTextContent("257");
    expect(summary).toHaveTextContent("617");
    const printed: [string, string][] = [
      ["GST", "5,441"],
      ["Income tax", "2,675"],
      ["Fixed charges", "1,000"],
      ["Credit carried forward", "1,359 CR"],
    ];
    for (const [label, val] of printed) {
      const row = screen.getByText(label, { selector: ".row span" }).closest(".row")!;
      expect(row).toHaveTextContent(val);
    }
  });

  it("Jul 26: nets to 93 + 152 = 245 billable units", () => {
    renderApp();
    click("Net metering", "radio");
    type("Import off-peak (kWh)", "475");
    type("Import peak (kWh)", "152");
    type("Export off-peak (kWh)", "382");
    expect(screen.getByTestId("net-summary")).toHaveTextContent(/93.*152.*245/);
  });

  it("owed balance shows payable and a late fee; credit does not", async () => {
    renderApp();
    type("Previous balance (Rs)", "1000");
    expect(screen.getByText(/of electricity charges, estimate/)).toBeInTheDocument();
    click(/Credit/, "radio"); // Rs 1,000 credit does not cover a ~Rs 12k bill, so it is still payable
    expect(screen.getByText(/of electricity charges, estimate/)).toBeInTheDocument();
    type("Previous balance (Rs)", "99999"); // now it does
    expect(screen.queryByText(/of electricity charges, estimate/)).not.toBeInTheDocument();
    expect(screen.getByTestId("hero-payable")).toHaveTextContent(/Nothing to pay/);
  });
});

describe("bill screen", () => {
  it("rejects non-numeric input", () => {
    renderApp();
    type("Units used (kWh)", "12ab");
    expect(screen.getByLabelText("Units used (kWh)")).toHaveValue("250");
  });

  it("caps fields at sensible maximums so the layout and totals stay readable", () => {
    renderApp();
    type("Units used (kWh)", "999999999999");
    expect(screen.getByLabelText("Units used (kWh)")).toHaveValue("1000000");
    type("GST (%)", "250");
    expect(screen.getByLabelText("GST (%)")).toHaveValue("100");
    type("Previous balance (Rs)", "999999999999");
    expect(screen.getByLabelText("Previous balance (Rs)")).toHaveValue("100000000");
  });

  it("slab mode: protected is cheaper than regular and falls back above 200", async () => {
    renderApp();
    click("Slabs", "radio");
    type("Units used (kWh)", "150");
    click("Protected", "radio");
    await waitFor(() => expect(heroNum()).toBeGreaterThan(0));
    let protectedTotal = 0;
    await waitFor(() => {
      protectedTotal = heroNum();
      expect(protectedTotal).toBeGreaterThan(0);
    });
    await new Promise((r) => setTimeout(r, 600)); // let the count-up settle
    protectedTotal = heroNum();
    click("Regular", "radio");
    await waitFor(() => expect(heroNum()).toBeGreaterThan(protectedTotal));
    click("Protected", "radio");
    type("Units used (kWh)", "250");
    expect(screen.getByText(/Protected rates stop at 200 units/)).toBeInTheDocument();
  });

  it("net surplus is reported, not billed", () => {
    renderApp();
    click("Net metering", "radio");
    type("Import off-peak (kWh)", "100");
    type("Export off-peak (kWh)", "340");
    expect(screen.getByTestId("net-surplus")).toHaveTextContent("240");
  });

  it("split clamps at 1 and shows the per-person row", () => {
    renderApp();
    click("More people");
    expect(screen.getByText(/Each of 2 pays/)).toBeInTheDocument();
    click("Fewer people");
    expect(screen.getByRole("button", { name: "Fewer people" })).toBeDisabled();
  });

  it("reset restores defaults and Undo brings the edits back", async () => {
    renderApp();
    type("Units used (kWh)", "999");
    click("Reset all fields");
    expect(screen.getByLabelText("Units used (kWh)")).toHaveValue("250");
    click("Undo");
    expect(screen.getByLabelText("Units used (kWh)")).toHaveValue("999");
  });
});

describe("history", () => {
  it("save, restore, delete + undo, clear + undo", async () => {
    renderApp();
    enterFeb26();
    save();
    type("Import off-peak (kWh)", "475");
    save();
    tab("History");
    expect(document.querySelectorAll(".history-item")).toHaveLength(2);

    // oldest entry is the Feb bill; restore it
    const items = document.querySelectorAll<HTMLElement>(".history-item");
    fireEvent.click(within(items[1]!).getByRole("button", { name: /Restore/ }));
    await screen.findByText(/38,346/, { selector: ".hero-total" });
    expect(screen.getByRole("radio", { name: "Net metering" })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    tab("History");
    fireEvent.click(
      within(document.querySelector<HTMLElement>(".history-item")!).getByRole("button", {
        name: /Delete/,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(document.querySelectorAll(".history-item")).toHaveLength(2);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument(),
    );

    click("Clear history");
    expect(screen.getByText(/No saved bills yet/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(document.querySelectorAll(".history-item")).toHaveLength(2);
  });

  it("is capped at 30 entries", () => {
    renderApp();
    for (let i = 0; i < 32; i++) save();
    tab("History");
    expect(document.querySelectorAll(".history-item")).toHaveLength(30);
  });
});

describe("meter", () => {
  it("validates, projects and hands units to the calculator", async () => {
    renderApp();
    tab("Meter");
    expect(screen.getByText("Enter both readings and dates.")).toBeInTheDocument();
    type("Reading at last bill", "1000");
    type("Reading today", "900");
    fireEvent.change(screen.getByLabelText("Last bill date"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("Today"), { target: { value: "2026-01-10" } });
    expect(screen.getByText(/lower than the last bill/)).toBeInTheDocument();
    type("Reading today", "1090");
    expect(screen.getByText(/300 units projected/)).toBeInTheDocument();
    click("Use projected units in calculator");
    expect(await screen.findByLabelText("Units used (kWh)")).toHaveValue("300");
  });

  it("in net mode, hands over as flat rate at the blended net average", async () => {
    renderApp();
    click("Net metering", "radio");
    type("Import off-peak (kWh)", "100");
    tab("Meter");
    type("Reading at last bill", "0");
    type("Reading today", "90");
    fireEvent.change(screen.getByLabelText("Last bill date"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("Today"), { target: { value: "2026-01-10" } });
    expect(screen.getByTestId("meter-net-note")).toHaveTextContent("40.53");
    click("Use projected units in calculator");
    expect(await screen.findByRole("radio", { name: "Flat rate" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByLabelText("Rate per unit (Rs)")).toHaveValue("40.53");
  });
});

describe("devices", () => {
  it("adds, totals, warns above 24h, removes, hands off", async () => {
    renderApp();
    tab("Devices");
    expect(screen.getByText(/Nothing added yet/)).toBeInTheDocument();
    click(/AC 1.5 ton/);
    click(/Fan/);
    await screen.findByText(/383/, { selector: ".hero-total" }); // (1500*8 + 75*10) * 30 / 1000 = 382.5
    fireEvent.change(screen.getByLabelText("Fan hours per day"), { target: { value: "30" } });
    expect(screen.getByLabelText("Fan hours per day")).toHaveValue("24");
    fireEvent.change(screen.getByLabelText("Fan watts"), { target: { value: "999999" } });
    expect(screen.getByLabelText("Fan watts")).toHaveValue("100000");
    click("Remove Fan");
    await waitFor(() => expect(screen.queryByLabelText("Fan watts")).not.toBeInTheDocument());
    click("Use in calculator");
    expect(await screen.findByLabelText("Units used (kWh)")).toHaveValue("360");
  });
});

describe("theme, persistence", () => {
  it("theme toggle animates the palette, flips <html class=dark> and is remembered", () => {
    renderApp();
    click("Switch to dark mode");
    expect(document.documentElement).toHaveClass("dark");
    expect(document.documentElement).toHaveClass("theme-transition");
    expect(localStorage.getItem("bijli.theme")).toBe("dark");
    click("Switch to light mode");
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("inputs survive a remount", () => {
    const { unmount } = renderApp();
    type("Units used (kWh)", "321");
    unmount();
    renderApp();
    expect(screen.getByLabelText("Units used (kWh)")).toHaveValue("321");
  });

  it("corrupted storage falls back to defaults instead of crashing", () => {
    localStorage.setItem("bijli.bill", "{oops");
    localStorage.setItem("bijli.history", "nope");
    renderApp();
    expect(screen.getByLabelText("Units used (kWh)")).toHaveValue("250");
  });

  it("re-shapes valid but malformed stored data instead of rendering it", () => {
    localStorage.setItem(
      "bijli.bill",
      JSON.stringify({ units: "999999999", gst: "250", split: 999, mode: "nonsense" }),
    );
    localStorage.setItem(
      "bijli.devices",
      JSON.stringify([null, { id: "fan", name: "Fan", watts: "999999", hours: "30" }]),
    );
    localStorage.setItem(
      "bijli.history",
      JSON.stringify([null, { id: "bad", date: "not a date" }]),
    );
    localStorage.setItem(
      "bijli.myBill",
      JSON.stringify({ id: "06115410477800", provider: "fesco", view: { money: {} } }),
    );
    renderApp();
    expect(screen.getByLabelText("Units used (kWh)")).toHaveValue("1000000");
    expect(screen.getByLabelText("GST (%)")).toHaveValue("100");
    tab("Devices");
    expect(screen.getByLabelText("Fan watts")).toHaveValue("100000");
    expect(screen.getByLabelText("Fan hours per day")).toHaveValue("24");
    tab("History");
    expect(screen.getByText(/No saved bills yet/)).toBeInTheDocument();
    tab("My bill");
    expect(screen.queryByTestId("bill-hero")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Reference number")).toHaveValue("06115410477800");
  });
});
