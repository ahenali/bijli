import { AnimatePresence, motion } from "framer-motion";
import { ArrowDownRight, ArrowUpRight, ChevronDown, Copy } from "lucide-react";
import { useState, type ReactNode } from "react";
import { todayISO } from "@/lib/dates";
import {
  PART_HELP,
  dueState,
  shortDue,
  summarize,
  usageVsAverage,
  vsLastMonth,
  type BillView,
  type ChargePart,
  providerLabel,
} from "@/lib/fesco";
import { CountUp, H2, Row, Segmented, compact, fmt, rs } from "./ui";
import type { Notify } from "./types";

/** Sections fade up one after another. Small offsets and short delays: it should feel like the page settling. */
const Section = ({
  i,
  children,
  className = "",
}: {
  i: number;
  children: ReactNode;
  className?: string;
}) => (
  <motion.section
    className={className}
    initial={{ opacity: 0, y: 14 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.35, delay: Math.min(i, 7) * 0.06, ease: [0.22, 1, 0.36, 1] }}
  >
    {children}
  </motion.section>
);

const OPACITY = [1, 0.7, 0.45, 0.28, 0.14];

/* ---------------------------------------------------------------------------------------------- */

function Hero({ b }: { b: BillView }) {
  const d = dueState(b, todayISO());
  const credit = d.state === "credit";
  const pill =
    d.state === "credit"
      ? "Credit carries forward"
      : d.state === "overdue"
        ? `Overdue by ${Math.abs(d.days!)} ${Math.abs(d.days!) === 1 ? "day" : "days"}`
        : d.state === "today"
          ? "Due today"
          : d.state === "unknown"
            ? `Due ${b.dueDate || "date unknown"}`
            : `Due ${shortDue(b)} · in ${d.days} ${d.days === 1 ? "day" : "days"}`;
  const urgent = d.state === "overdue" || d.state === "today" || d.state === "soon";
  return (
    <section className="hero" data-testid="bill-hero">
      <p className="text-sm font-semibold opacity-60">
        {providerLabel(b.company)}
        {b.month ? ` · ${b.month} · ` : " · "}
        {credit ? "Nothing to pay" : "You need to pay"}
      </p>
      <p className="hero-total">
        <CountUp value={Math.abs(b.money.total)} />
        {credit && <span className="ml-2 text-2xl font-bold opacity-70">CR</span>}
      </p>
      <p className={`pill mt-3 ${urgent ? "pill-solid" : ""}`} data-testid="due-pill">
        {pill}
      </p>
    </section>
  );
}

function InShort({ b }: { b: BillView }) {
  const lines = summarize(b, todayISO());
  if (!lines.length) return null;
  return (
    <div className="card" data-testid="in-short">
      <p className="text-xs font-bold text-muted-foreground">In short</p>
      <p className="mt-1.5 text-[15px] leading-relaxed font-semibold">{lines.join(" ")}</p>
    </div>
  );
}

function Adds({ b }: { b: BillView }) {
  const m = b.money;
  const lines: { label: string; hint: string; value: number; sign: "+" | "−" }[] = [
    {
      label: "This month's bill",
      hint: "Electricity, fixed charges and taxes for the month",
      value: m.current,
      sign: "+",
    },
  ];
  if (m.fpa)
    lines.push({
      label: "Fuel adjustment (FPA)",
      hint: "Billed on top of the monthly bill",
      value: m.fpa,
      sign: "+",
    });
  if (m.arrears > 0)
    lines.push({
      label: "Unpaid earlier bills",
      hint: "Still owing from past months",
      value: m.arrears,
      sign: "+",
    });
  if (m.arrears < 0)
    lines.push({
      label: "Credit from earlier",
      hint: "You overpaid before, so this comes off",
      value: -m.arrears,
      sign: "−",
    });
  if (m.installment)
    lines.push({
      label: "Instalment",
      hint: "Part of an agreed payment plan",
      value: m.installment,
      sign: "+",
    });
  if (m.adjustments)
    lines.push({
      label: "Adjustment",
      hint: "A correction applied by your electricity provider",
      value: Math.abs(m.adjustments),
      sign: m.adjustments < 0 ? "−" : "+",
    });
  if (m.credits)
    lines.push({
      label: "Other credits",
      hint: "Credits applied to this bill",
      value: m.credits,
      sign: "−",
    });
  const credit = m.total <= 0;
  return (
    <div data-testid="adds-up">
      <H2>How your total adds up</H2>
      {lines.map((l) => (
        <div key={l.label} className="row !items-start">
          <span className="min-w-0">
            <span className="block text-foreground">{l.label}</span>
            <span className="block text-[11px] text-muted-foreground">{l.hint}</span>
          </span>
          <b className="shrink-0 font-extrabold whitespace-nowrap tabular-nums">
            {l.sign} {rs(l.value)}
          </b>
        </div>
      ))}
      <Row
        strong
        label={credit ? "Credit carried forward" : "Total to pay"}
        value={credit ? `${rs(Math.abs(m.total))} CR` : rs(m.total)}
      />
      {!b.reconciles && (
        <p className="note" data-testid="no-reconcile">
          These lines don't quite add up to the provider's total, so the bill may include something
          not itemised here. The total above is the provider's own figure.
        </p>
      )}
    </div>
  );
}

function Parts({ b }: { b: BillView }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!b.parts.length) return null;
  const sum = b.parts.reduce((a, p) => a + p.amount, 0);
  const m = b.money;
  // Net electricity charges = energy + fixed + F.C./QTA. If gross - subsidy matches that, the subsidy is already deducted.
  const net = b.parts
    .filter((p) => p.key === "energy" || p.key === "fixed" || p.key === "adjust")
    .reduce((a, p) => a + p.amount, 0);
  const subsidyShown =
    m.subsidy > 0 &&
    m.grossElectricity !== null &&
    Math.abs(m.grossElectricity - m.subsidy - net) < 2;
  return (
    <div data-testid="parts">
      <H2>Where this month's charges go</H2>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {b.parts.map((p: ChargePart, i) => (
          <motion.i
            key={p.key}
            className="block h-full basis-0 rounded-full bg-foreground"
            style={{ opacity: OPACITY[i] }}
            initial={{ flexGrow: 0.0001 }}
            animate={{ flexGrow: Math.max(p.amount / sum, 0.0001) }}
            transition={{ type: "spring", stiffness: 120, damping: 22, delay: 0.25 + i * 0.05 }}
          />
        ))}
      </div>
      <ul className="mt-2">
        {b.parts.map((p, i) => {
          const on = open === p.key;
          return (
            <li key={p.key} className="border-b border-border">
              <button
                className="flex min-h-14 w-full items-center gap-3 py-3 text-left"
                aria-expanded={on}
                aria-controls={`part-${p.key}`}
                onClick={() => setOpen(on ? null : p.key)}
              >
                <i
                  className="block h-3 w-3 shrink-0 rounded-full bg-foreground"
                  style={{ opacity: OPACITY[i] }}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 text-[15px] font-semibold">{p.label}</span>
                <span className="text-right">
                  <b className="block font-extrabold tabular-nums">{rs(p.amount)}</b>
                  <span className="block text-[11px] font-semibold tabular-nums text-muted-foreground">
                    {Math.round((p.amount / sum) * 100)}%
                  </span>
                </span>
                <ChevronDown
                  size={16}
                  strokeWidth={1.75}
                  className={`shrink-0 text-muted-foreground transition-transform duration-200 ${on ? "rotate-180" : ""}`}
                  aria-hidden
                />
              </button>
              <AnimatePresence initial={false}>
                {on && (
                  <motion.p
                    id={`part-${p.key}`}
                    className="overflow-hidden pr-7 pl-6 text-sm leading-relaxed text-muted-foreground"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1, paddingBottom: 14 }}
                    exit={{ height: 0, opacity: 0, paddingBottom: 0 }}
                    transition={{ duration: 0.22 }}
                  >
                    {PART_HELP[p.key]}
                  </motion.p>
                )}
              </AnimatePresence>
            </li>
          );
        })}
      </ul>
      {subsidyShown && (
        <p className="note" data-testid="subsidy-note">
          A government subsidy of {rs(m.subsidy)} has already been taken off your electricity
          charges. Without it they would have been {rs(m.grossElectricity!)}.
        </p>
      )}
    </div>
  );
}

/** "↘ 20 fewer units" (the caller adds what it is compared to). */
function Delta({ value }: { value: number }) {
  if (value === 0)
    return <span className="font-bold text-foreground">The same number of units</span>;
  const up = value > 0;
  return (
    <span className="inline-flex items-center gap-1 font-bold text-foreground">
      {up ? (
        <ArrowUpRight size={14} strokeWidth={2} aria-hidden />
      ) : (
        <ArrowDownRight size={14} strokeWidth={2} aria-hidden />
      )}
      {fmt(Math.abs(value))} {up ? "more" : "fewer"} units
    </span>
  );
}

function Usage({ b }: { b: BillView }) {
  const u = b.units;
  const vs = usageVsAverage(b);
  const last = vsLastMonth(b);
  return (
    <div data-testid="usage">
      <H2>Your electricity use</H2>
      <div className="card">
        <p className="text-3xl font-extrabold tabular-nums">
          {u.used !== null ? fmt(u.used) : "—"}{" "}
          <span className="text-base font-bold text-muted-foreground">units</span>
        </p>
        <div className="mt-3 space-y-1.5 text-sm text-muted-foreground">
          {last && last.units !== null && (
            <p>
              <Delta value={last.units} /> than in {last.month}
            </p>
          )}
          {vs && (
            <p>
              <Delta value={Math.round(u.used! - vs.avg)} /> than your usual ({fmt(vs.avg)} a month)
            </p>
          )}
        </div>
      </div>
      {u.previous !== null && u.present !== null && (
        <Row label="Meter reading" value={`${fmt(u.previous)} → ${fmt(u.present)}`} />
      )}
      {u.multiplier !== null && u.multiplier !== 1 && (
        <Row label="Meter multiplier" value={`× ${u.multiplier}`} />
      )}
      {b.rateLines.map((l) => (
        <Row
          key={`${l.rate}-${l.units}`}
          label={`${fmt(l.units)} units at`}
          value={`${rs(l.rate, 2)} each`}
        />
      ))}
      {b.loadKw !== null && b.parts.find((p) => p.key === "fixed") && (
        <Row
          label={`Fixed charge (${b.loadKw} kW load)`}
          value={rs(b.parts.find((p) => p.key === "fixed")!.amount)}
        />
      )}
    </div>
  );
}

function SavingsAdvice({ b }: { b: BillView }) {
  const average = usageVsAverage(b);
  const used = b.units.used;
  const difference = average && used !== null ? Math.round(used - average.avg) : 0;
  const rateUnits = b.rateLines.reduce((sum, line) => sum + line.units, 0);
  const averageRate =
    rateUnits > 0
      ? b.rateLines.reduce((sum, line) => sum + line.rate * line.units, 0) / rateUnits
      : null;
  const lateSurcharge = Math.max(0, ...b.late.map((line) => line.surcharge));

  if ((!average || used === null) && lateSurcharge === 0) return null;

  return (
    <section className="card" data-testid="savings-advice">
      <h2 className="text-[15px] font-extrabold">Ways to lower what you pay</h2>
      {average && used !== null && difference > 0 && (
        <div className="mt-2">
          <p className="text-sm leading-relaxed text-muted-foreground">
            This month you used {fmt(difference)} more units than your 12-month average of{" "}
            {fmt(average.avg)}. Check the run-time of high-use appliances and try to bring next
            month closer to your average.
          </p>
          {averageRate !== null && (
            <p className="mt-2 text-sm leading-relaxed">
              Using {fmt(difference)} fewer units would reduce the energy charge by about{" "}
              <b>{rs(difference * averageRate)}</b> at this bill&apos;s average energy rate, before
              taxes and adjustments. Actual savings depend on your tariff.
            </p>
          )}
        </div>
      )}
      {average && used !== null && difference <= 0 && (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          You used {fmt(Math.abs(difference))} fewer units than your 12-month average. Keep checking
          meter readings and compare high-use appliances next month; seasonal use can vary.
        </p>
      )}
      {lateSurcharge > 0 && (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          This bill lists up to {rs(lateSurcharge)} in late-payment charges. Pay by{" "}
          {shortDue(b) || "the due date"} to avoid them.
        </p>
      )}
    </section>
  );
}

function History({ b }: { b: BillView }) {
  const [metric, setMetric] = useState<"bill" | "units">("bill");
  if (!b.history.length) return null;
  // 11 past months + this bill = 12 bars
  const past = b.history.slice(-11);
  const now = {
    month: b.month,
    short: b.month.slice(0, 1).toUpperCase() + b.month.slice(1, 3).toLowerCase(),
    value: metric === "bill" ? b.money.current : b.units.used,
    now: true,
    unpaid: false,
  };
  const bars = [
    ...past.map((h) => ({
      month: h.month,
      short: h.short,
      value: metric === "bill" ? h.bill : h.units,
      now: false,
      unpaid: h.status === "unpaid" || h.status === "part",
    })),
    now,
  ];
  const vals = bars.map((x) => x.value ?? 0);
  const max = Math.max(1, ...vals);
  // Stats cover the full 12 months of history, not just the bars that fit on screen.
  const known = b.history.filter((h) => (metric === "bill" ? h.bill : h.units) !== null);
  const high = known.reduce<(typeof known)[number] | null>(
    (a, h) =>
      (metric === "bill" ? h.bill! : h.units!) > (a ? (metric === "bill" ? a.bill! : a.units!) : -1)
        ? h
        : a,
    null,
  );
  const avg = known.length
    ? known.reduce((a, h) => a + (metric === "bill" ? h.bill! : h.units!), 0) / known.length
    : 0;
  const unit = metric === "bill" ? "Rs " : "";
  const unpaidCount = past.filter((h) => h.status === "unpaid" || h.status === "part").length;
  return (
    <div data-testid="history">
      <H2>Last 12 months</H2>
      <Segmented
        id="hist-metric"
        label="Chart shows"
        value={metric}
        onChange={setMetric}
        options={[
          { value: "bill", label: "Bill (Rs)" },
          { value: "units", label: "Units" },
        ]}
      />
      <div
        className="mt-4"
        role="img"
        aria-label={`Bar chart of ${metric === "bill" ? "bills" : "units"} for the last ${bars.length} months`}
      >
        <div className="flex h-36 items-end gap-1 border-b border-border">
          {bars.map((x, i) => (
            <div
              key={`${x.month}-${i}`}
              className="flex h-full min-w-0 flex-1 flex-col justify-end"
              title={`${x.month}: ${unit}${fmt(x.value ?? 0)}`}
            >
              <motion.i
                className="block rounded-t-[5px] bg-foreground"
                style={{ opacity: x.now ? 1 : 0.28 }}
                initial={{ height: 0 }}
                animate={{ height: `${((x.value ?? 0) / max) * 100 * 0.88}%` }}
                transition={{ type: "spring", stiffness: 130, damping: 22, delay: 0.15 + i * 0.03 }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex gap-1">
          {bars.map((x, i) => (
            <span
              key={`${x.month}-${i}`}
              className={`min-w-0 flex-1 text-center text-[9px] leading-tight font-semibold ${x.now ? "text-foreground" : "text-muted-foreground"}`}
            >
              {x.short}
              <span className="block h-2.5">
                {x.unpaid && (
                  <i
                    className="mx-auto block h-1.5 w-1.5 rounded-full border-[1.5px] border-foreground"
                    title="Unpaid or part-paid"
                  />
                )}
              </span>
            </span>
          ))}
        </div>
      </div>
      <p className="note !mt-1">
        This bill is the dark bar.
        {unpaidCount > 0 &&
          ` Circles mark ${unpaidCount} unpaid or part-paid ${unpaidCount === 1 ? "month" : "months"}.`}
      </p>
      {high && (
        <div className="mt-2">
          <Row label="Average (12 months)" value={`${unit}${fmt(avg)}`} />
          <Row
            label={`Highest (${high.month})`}
            value={`${unit}${fmt(metric === "bill" ? high.bill! : high.units!)}`}
          />
        </div>
      )}
    </div>
  );
}

function Late({ b }: { b: BillView }) {
  if (b.money.total <= 0 || b.late.length === 0) return null;
  return (
    <div data-testid="late">
      <H2>Paying late costs more</H2>
      <p className="note !mt-0 mb-1">
        Late payments add a surcharge after the due date. It grows if you wait.
      </p>
      <Row label={`By ${shortDue(b)}`} value={rs(b.money.total)} />
      {b.late.map((l) => (
        <Row key={l.period} label={l.period} value={`${rs(l.amount)}  (+${rs(l.surcharge)})`} />
      ))}
    </div>
  );
}

function Account({ b, notify }: { b: BillView; notify: Notify }) {
  const [open, setOpen] = useState(false);
  const rows: [string, string][] = (
    [
      ["Name", b.name],
      ["Address", b.address],
      ["Consumer ID", b.consumerId],
      ["Reference no.", b.referenceNo],
      ["Meter no.", b.meterNo],
      ["Tariff", b.tariff],
      ["Sanctioned load", b.loadKw !== null ? `${b.loadKw} kW` : ""],
      ["Sub-division", [b.subDivision, b.division].filter(Boolean).join(", ")],
      ["Reading date", b.readingDate],
      ["Issue date", b.issueDate],
    ] as [string, string][]
  ).filter(([, v]) => v);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify("Reference number copied");
    } catch {
      notify("Couldn't copy. Select the number instead.");
    }
  };
  return (
    <div data-testid="account">
      <button
        className="section-title !mb-0 flex min-h-11 w-full items-center justify-between"
        aria-expanded={open}
        aria-controls="acct"
        onClick={() => setOpen(!open)}
      >
        Account details
        <ChevronDown
          size={16}
          strokeWidth={1.75}
          className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id="acct"
            className="overflow-hidden"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25 }}
          >
            {rows.map(([k, v]) => (
              <div key={k} className="row !items-start">
                <span className="shrink-0 text-muted-foreground">{k}</span>
                <b className="flex items-start gap-2 text-right font-bold break-words">
                  {v}
                  {k === "Reference no." && (
                    <button
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground active:scale-90"
                      aria-label="Copy reference number"
                      onClick={() => copy(v)}
                    >
                      <Copy size={15} strokeWidth={1.75} />
                    </button>
                  )}
                </b>
              </div>
            ))}
            {b.meterCount > 1 && (
              <p className="note">This ID has {b.meterCount} meters. Showing the first.</p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function BillReport({
  view,
  notify,
  onTryCalculator,
  calculatorUnavailable,
}: {
  view: BillView;
  notify: Notify;
  onTryCalculator?: (() => void) | undefined;
  calculatorUnavailable?: boolean | undefined;
}) {
  return (
    <div className="space-y-4">
      <Section i={0}>
        <Hero b={view} />
        {onTryCalculator ? (
          <button className="btn-primary !mt-3" onClick={onTryCalculator}>
            Try changes in the calculator
          </button>
        ) : (
          calculatorUnavailable && (
            <p className="note !mt-3 text-center">
              This bill doesn&apos;t include enough usage and rate details to prefill the
              calculator.
            </p>
          )
        )}
      </Section>
      <Section i={1}>
        <InShort b={view} />
      </Section>
      <Section i={2}>
        <Adds b={view} />
      </Section>
      <Section i={3}>
        <Parts b={view} />
      </Section>
      <Section i={4}>
        <Usage b={view} />
      </Section>
      <Section i={5}>
        <SavingsAdvice b={view} />
      </Section>
      <Section i={6}>
        <History b={view} />
      </Section>
      <Section i={7}>
        <Late b={view} />
      </Section>
      <Section i={8}>
        <Account b={view} notify={notify} />
      </Section>
    </div>
  );
}
