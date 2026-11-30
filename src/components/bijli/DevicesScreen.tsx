import { AnimatePresence, motion } from "framer-motion";
import { Plus, X } from "lucide-react";
import { applianceKwh, computeBill, num, withUnits, type BillInputs } from "@/lib/calc";
import { APPLIANCE_PRESETS } from "@/lib/tariff";
import { uid } from "@/lib/utils";
import { CountUp, Hero, Title, fmt } from "./ui";
import type { Appliance } from "./types";

export function DevicesScreen({
  list,
  setList,
  inputs,
  onUse,
}: {
  list: Appliance[];
  setList: (f: (l: Appliance[]) => Appliance[]) => void;
  inputs: BillInputs;
  onUse: (u: number) => void;
}) {
  const rows = list.map((a) => ({
    a,
    kwh: applianceKwh([{ watts: num(a.watts), hours: Math.min(24, num(a.hours)) }]),
  }));
  const kwh = rows.reduce((s, r) => s + r.kwh, 0);
  const cost = computeBill(withUnits(inputs, kwh)).total;
  const biggest = Math.max(1e-9, ...rows.map((r) => r.kwh));
  const overDay = list.some((a) => num(a.hours) > 24);
  const upd = (id: string, k: "watts" | "hours", v: string) => {
    if (v !== "" && !/^\d*\.?\d*$/.test(v)) return;
    setList((l) => l.map((a) => (a.id === id ? { ...a, [k]: v } : a)));
  };

  return (
    <div>
      <Title>Appliance estimator</Title>
      <div className="mt-5">
        <Hero label="Monthly use">
          <p className="hero-total">
            <CountUp prefix="" value={kwh} /> <span className="text-2xl">kWh</span>
          </p>
          <p className="text-sm font-semibold opacity-80 tabular-nums">
            Estimated bill <CountUp value={cost} />
          </p>
        </Hero>
      </div>

      <p className="section-title">Add an appliance</p>
      <div className="flex flex-wrap gap-2">
        {APPLIANCE_PRESETS.map((p) => (
          <button
            key={p.name}
            className="chip"
            onClick={() =>
              setList((l) => [
                ...l,
                { id: uid(), name: p.name, watts: String(p.watts), hours: String(p.hours) },
              ])
            }
          >
            <Plus size={14} strokeWidth={1.5} /> {p.name}
          </button>
        ))}
      </div>

      {list.length > 0 && (
        <div className="mt-6">
          <div className="appliance text-xs font-semibold text-muted-foreground">
            <span>Appliance</span>
            <span className="text-center">Watts</span>
            <span className="text-center">Hours/day</span>
            <span />
          </div>
          <AnimatePresence initial={false}>
            {rows.map(({ a, kwh: k }) => (
              <motion.div
                key={a.id}
                layout="position"
                className="overflow-hidden border-b border-border"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.25 }}
              >
                <div className="appliance !pb-1">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{a.name}</span>
                    <span className="block text-[11px] tabular-nums text-muted-foreground">
                      {fmt(k, 1)} kWh/mo
                    </span>
                  </span>
                  <input
                    className="mini-input"
                    inputMode="decimal"
                    aria-label={`${a.name} watts`}
                    value={a.watts}
                    onChange={(e) => upd(a.id, "watts", e.target.value)}
                  />
                  <input
                    className="mini-input"
                    inputMode="decimal"
                    aria-label={`${a.name} hours per day`}
                    aria-invalid={num(a.hours) > 24 ? true : undefined}
                    data-invalid={num(a.hours) > 24 ? "" : undefined}
                    value={a.hours}
                    onChange={(e) => upd(a.id, "hours", e.target.value)}
                  />
                  <button
                    className="icon-btn-ghost"
                    aria-label={`Remove ${a.name}`}
                    onClick={() => setList((l) => l.filter((x) => x.id !== a.id))}
                  >
                    <X size={18} strokeWidth={1.5} />
                  </button>
                </div>
                <i className="mb-2.5 block h-1 overflow-hidden rounded-full bg-border" aria-hidden>
                  <b
                    className="device-bar"
                    style={{ width: `${Math.min(100, (k / biggest) * 100)}%` }}
                  />
                </i>
              </motion.div>
            ))}
          </AnimatePresence>
          {overDay && (
            <p role="alert" className="note !text-foreground">
              A day only has 24 hours, so anything above 24 is counted as 24.
            </p>
          )}
          <button className="btn-primary" onClick={() => onUse(Math.round(kwh))}>
            Use in calculator
          </button>
        </div>
      )}
      {list.length === 0 && <p className="empty">Nothing added yet. Tap an appliance above.</p>}
    </div>
  );
}
