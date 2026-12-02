import { AnimatePresence, motion } from "framer-motion";
import { Check, Minus, Plus, RotateCcw } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { activeSlabs, slabIndex, slabPortion, type BillResult } from "@/lib/calc";
import { BILL_LIMITS } from "@/lib/limits";
import { LATE_FEE_PCT, SPLIT_MAX, SPLIT_MIN } from "@/lib/tariff";
import { CountUp, Field, H2, Hero, Row, SegBar, Segmented, fmt, rs } from "./ui";
import type { BillState } from "./types";

const Reveal = ({ children }: { children: React.ReactNode }) => (
  <motion.div
    initial={{ height: 0, opacity: 0 }}
    animate={{ height: "auto", opacity: 1 }}
    exit={{ height: 0, opacity: 0 }}
    transition={{ duration: 0.25, ease: "easeOut" }}
    className="overflow-hidden"
  >
    {children}
  </motion.div>
);

export function BillScreen({
  bill,
  setBill,
  result,
  units,
  arrears,
  onSave,
  onReset,
}: {
  bill: BillState;
  setBill: (f: (b: BillState) => BillState) => void;
  result: BillResult;
  units: number;
  arrears: number;
  onSave: () => void;
  onReset: () => void;
}) {
  const [saved, setSaved] = useState(false);
  const set = (k: keyof BillState) => (v: string) => setBill((b) => ({ ...b, [k]: v }));
  const slab = bill.mode === "slab";
  const net = bill.mode === "net";
  const slabs = activeSlabs(units, bill.consumer);
  const cur = slabIndex(units, slabs);
  const hasBalance = arrears !== 0;
  const sliderUnits = Number.isFinite(units) ? Math.min(Math.max(units, 0), 1000) : 0;
  const rangeStyle = {
    "--range-pct": `${(sliderUnits / 1000) * 100}%`,
  } as CSSProperties;

  return (
    <div>
      <Hero label="Estimated bill">
        <p className="hero-total">
          <CountUp value={result.total} />
        </p>
        <SegBar
          parts={[
            { label: "Energy", value: result.energy },
            { label: "Taxes", value: result.duty + result.gst + result.other + result.incomeTax },
            { label: "FPA & surcharges", value: result.fpa + result.surcharge + result.qta },
            { label: "Fixed", value: result.fixed },
          ]}
        />
        <p className="mt-4 text-sm font-semibold opacity-80 tabular-nums">
          {rs(result.perUnit, 2)} per unit, all-in
          {bill.split > 1 && ` · ${rs(result.each)} each`}
        </p>
        <AnimatePresence initial={false}>
          {hasBalance && (
            <Reveal>
              <p
                className="mt-4 border-t border-background/20 pt-3 text-sm font-semibold tabular-nums"
                data-testid="hero-payable"
              >
                {result.credit
                  ? `Nothing to pay · ${rs(Math.abs(result.payable))} credit carried forward`
                  : `${rs(result.payable)} to pay with your previous balance`}
              </p>
            </Reveal>
          )}
        </AnimatePresence>
      </Hero>

      <div className="mt-4">
        <Segmented
          id="mode"
          label="Billing method"
          value={bill.mode}
          onChange={(v) => setBill((b) => ({ ...b, mode: v }))}
          options={[
            { value: "flat", label: "Flat rate" },
            { value: "slab", label: "Slabs" },
            { value: "net", label: "Net metering" },
          ]}
        />
      </div>
      <AnimatePresence initial={false}>
        {slab && (
          <Reveal key="slab-opts">
            <div className="pt-2">
              <Segmented
                id="consumer"
                label="Consumer type"
                value={bill.consumer}
                onChange={(v) => setBill((b) => ({ ...b, consumer: v }))}
                options={[
                  { value: "regular", label: "Regular" },
                  { value: "protected", label: "Protected" },
                ]}
              />
              <label className="check">
                <input
                  type="checkbox"
                  checked={bill.wholeAtSlab}
                  onChange={(e) => setBill((b) => ({ ...b, wholeAtSlab: e.target.checked }))}
                />
                Charge every unit at the slab rate
              </label>
              {bill.consumer === "protected" && units > 200 && (
                <p className="note">Protected rates stop at 200 units, so regular rates apply.</p>
              )}
            </div>
          </Reveal>
        )}
      </AnimatePresence>

      {net ? (
        <>
          <H2>Meter units this month</H2>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Import off-peak (kWh)"
              value={bill.importOff}
              onChange={set("importOff")}
              limit={BILL_LIMITS.importOff}
            />
            <Field
              label="Import peak (kWh)"
              value={bill.importPeak}
              onChange={set("importPeak")}
              limit={BILL_LIMITS.importPeak}
            />
            <Field
              label="Export off-peak (kWh)"
              value={bill.exportOff}
              onChange={set("exportOff")}
              limit={BILL_LIMITS.exportOff}
            />
            <Field
              label="Export peak (kWh)"
              value={bill.exportPeak}
              onChange={set("exportPeak")}
              limit={BILL_LIMITS.exportPeak}
            />
          </div>
          <div className="mt-3" data-testid="net-summary">
            <Row label="Net off-peak" value={`${fmt(result.netOff, 1)} kWh`} />
            <Row label="Net peak" value={`${fmt(result.netPeak, 1)} kWh`} />
            <Row strong label="Billable units" value={`${fmt(result.units, 1)} kWh`} />
          </div>
          <AnimatePresence initial={false}>
            {(result.surplusOff > 0 || result.surplusPeak > 0) && (
              <Reveal>
                <p className="note" data-testid="net-surplus">
                  You exported {fmt(result.surplusOff + result.surplusPeak, 1)} more units than you
                  imported in{" "}
                  {result.surplusOff > 0 && result.surplusPeak > 0
                    ? "both bands"
                    : result.surplusOff > 0
                      ? "off-peak"
                      : "peak"}
                  . Surplus units aren't charged here. Whether they carry forward depends on your
                  net-metering terms.
                </p>
              </Reveal>
            )}
          </AnimatePresence>
          <H2>Tariff on your bill</H2>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Off-peak rate (Rs)"
              value={bill.offRate}
              onChange={set("offRate")}
              limit={BILL_LIMITS.offRate}
            />
            <Field
              label="Peak rate (Rs)"
              value={bill.peakRate}
              onChange={set("peakRate")}
              limit={BILL_LIMITS.peakRate}
            />
          </div>
        </>
      ) : (
        <>
          <H2>Your numbers</H2>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Units used (kWh)"
              value={bill.units}
              onChange={set("units")}
              limit={BILL_LIMITS.units}
            />
            {slab ? (
              <Field label="Effective rate (Rs)" value={fmt(result.effectiveRate, 2)} readOnly />
            ) : (
              <Field
                label="Rate per unit (Rs)"
                value={bill.rate}
                onChange={set("rate")}
                limit={BILL_LIMITS.rate}
              />
            )}
          </div>
          <input
            type="range"
            min={0}
            max={1000}
            step={1}
            className="range"
            style={rangeStyle}
            aria-label="Units used"
            value={sliderUnits}
            onChange={(e) => set("units")(e.target.value)}
          />
          <div className="mt-1 flex justify-between px-1 text-[10px] font-semibold tabular-nums text-muted-foreground">
            <span>0</span>
            <span>1000 kWh</span>
          </div>
        </>
      )}

      <H2>Charges on your bill</H2>
      <div className="grid grid-cols-2 gap-3">
        <Field
          label="FPA (Rs/unit)"
          value={bill.fpa}
          onChange={set("fpa")}
          limit={BILL_LIMITS.fpa}
        />
        <Field
          label="FC surcharge (Rs/unit)"
          value={bill.surcharge}
          onChange={set("surcharge")}
          limit={BILL_LIMITS.surcharge}
        />
        <Field
          label="QTA (Rs/unit)"
          value={bill.qta}
          onChange={set("qta")}
          limit={BILL_LIMITS.qta}
        />
        <Field label="GST (%)" value={bill.gst} onChange={set("gst")} limit={BILL_LIMITS.gst} />
        <Field
          label="Electricity duty (%)"
          value={bill.duty}
          onChange={set("duty")}
          limit={BILL_LIMITS.duty}
        />
        <Field
          label="Income tax (Rs)"
          value={bill.incomeTax}
          onChange={set("incomeTax")}
          limit={BILL_LIMITS.incomeTax}
        />
        <Field
          label="Sanctioned load (kW)"
          value={bill.load}
          onChange={set("load")}
          limit={BILL_LIMITS.load}
        />
        <Field
          label="Fixed charge (Rs/kW)"
          value={bill.fixedPerKw}
          onChange={set("fixedPerKw")}
          limit={BILL_LIMITS.fixedPerKw}
        />
        <Field
          label="TV fee / other (Rs)"
          value={bill.other}
          onChange={set("other")}
          limit={BILL_LIMITS.other}
        />
        <Field
          label="Previous balance (Rs)"
          value={bill.arrears}
          onChange={set("arrears")}
          limit={BILL_LIMITS.arrears}
        />
      </div>
      <AnimatePresence initial={false}>
        {hasBalance && (
          <Reveal>
            <div className="pt-2">
              <Segmented
                id="balance"
                label="Previous balance is"
                value={bill.arrearsCredit ? "credit" : "owed"}
                onChange={(v) => setBill((b) => ({ ...b, arrearsCredit: v === "credit" }))}
                options={[
                  { value: "owed", label: "Owed (arrears)" },
                  { value: "credit", label: "Credit (CR)" },
                ]}
              />
            </div>
          </Reveal>
        )}
      </AnimatePresence>
      <p className="note">
        Copy these from your bill. Rates change, so treat this as a close estimate.
      </p>

      <H2>Breakdown</H2>
      <Row label="Energy charges" value={rs(result.energy)} dim={result.energy === 0} />
      <Row label="Fuel adjustment (FPA)" value={rs(result.fpa)} dim={result.fpa === 0} />
      <Row label="F.C. surcharge" value={rs(result.surcharge)} dim={result.surcharge === 0} />
      <Row label="Quarterly adjustment (QTA)" value={rs(result.qta)} dim={result.qta === 0} />
      <Row label="Fixed charges" value={rs(result.fixed)} dim={result.fixed === 0} />
      <Row label="Electricity duty" value={rs(result.duty)} dim={result.duty === 0} />
      <Row label="GST" value={rs(result.gst)} dim={result.gst === 0} />
      <Row label="Income tax" value={rs(result.incomeTax)} dim={result.incomeTax === 0} />
      <Row label="TV fee / other" value={rs(result.other)} dim={result.other === 0} />
      <Row strong label="Current bill" value={rs(result.total)} />
      {hasBalance && (
        <>
          <Row
            label={bill.arrearsCredit ? "Previous credit" : "Previous balance"}
            value={`${bill.arrearsCredit ? "−" : "+"}${rs(arrears < 0 ? -arrears : arrears)}`}
          />
          {result.credit ? (
            <Row
              strong
              label="Credit carried forward"
              value={`${rs(Math.abs(result.payable))} CR`}
            />
          ) : (
            <Row strong label="Payable by due date" value={rs(result.payable)} />
          )}
          {!result.credit && result.lateFee > 0 && (
            <Row
              label={`After the last date (+${LATE_FEE_PCT}% of electricity charges, estimate)`}
              value={rs(result.payable + result.lateFee)}
            />
          )}
        </>
      )}
      {bill.split > 1 && (
        <Row strong label={`Each of ${bill.split} pays (current bill)`} value={rs(result.each)} />
      )}

      {slab && (
        <>
          <H2>Slab rates</H2>
          {slabs.map((s, i) => {
            const size = Number.isFinite(s.to) ? s.to - s.from + 1 : 300;
            const fill = Math.min(1, slabPortion(units, s) / size);
            return (
              <div key={s.from} className={`slab ${i === cur && units > 0 ? "slab-current" : ""}`}>
                <span>{Number.isFinite(s.to) ? `${s.from}–${s.to}` : `${s.from - 1}+`}</span>
                <i className="slab-track">
                  <b style={{ width: `${fill * 100}%` }} />
                </i>
                <span className="text-right">{rs(s.rate, 2)}</span>
              </div>
            );
          })}
          <p className="note">NEPRA 2026 base rates. FPA and other charges are added above.</p>
        </>
      )}

      <div className="mt-6 flex min-h-11 items-center justify-between">
        <span className="text-sm font-semibold" id="split-label">
          Split between people
        </span>
        <div className="flex items-center gap-3" role="group" aria-labelledby="split-label">
          <button
            className="icon-btn"
            aria-label="Fewer people"
            disabled={bill.split <= SPLIT_MIN}
            onClick={() => setBill((b) => ({ ...b, split: Math.max(SPLIT_MIN, b.split - 1) }))}
          >
            <Minus size={18} strokeWidth={1.5} />
          </button>
          <b className="w-6 text-center text-lg font-extrabold tabular-nums" aria-live="polite">
            {bill.split}
          </b>
          <button
            className="icon-btn"
            aria-label="More people"
            disabled={bill.split >= SPLIT_MAX}
            onClick={() => setBill((b) => ({ ...b, split: Math.min(SPLIT_MAX, b.split + 1) }))}
          >
            <Plus size={18} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      <button
        className="btn-primary"
        onClick={() => {
          onSave();
          setSaved(true);
          setTimeout(() => setSaved(false), 1400);
        }}
      >
        <span className="relative inline-flex items-center justify-center gap-2">
          <AnimatePresence initial={false} mode="popLayout">
            {saved ? (
              <motion.span
                key="saved"
                className="inline-flex items-center gap-2"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
              >
                <Check size={18} strokeWidth={2.5} /> Saved
              </motion.span>
            ) : (
              <motion.span
                key="save"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
              >
                Save to history
              </motion.span>
            )}
          </AnimatePresence>
        </span>
      </button>
      <button className="btn-ghost" onClick={onReset}>
        <RotateCcw size={15} strokeWidth={1.75} /> Reset all fields
      </button>
    </div>
  );
}
