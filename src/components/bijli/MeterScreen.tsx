import { computeBill, meterProjection, withUnits, type BillInputs } from "@/lib/calc";
import { todayISO } from "@/lib/dates";
import { METER_LIMIT } from "@/lib/limits";
import { CountUp, Field, Hero, Row, Title, fmt, rs } from "./ui";
import type { MeterState } from "./types";

export function MeterScreen({
  meter,
  setMeter,
  inputs,
  onUse,
}: {
  meter: MeterState;
  setMeter: (f: (m: MeterState) => MeterState) => void;
  inputs: BillInputs;
  onUse: (u: number) => void;
}) {
  const set = (k: keyof MeterState) => (v: string) => setMeter((m) => ({ ...m, [k]: v }));
  const today = todayISO();
  const r = meterProjection(meter.last, meter.today, meter.lastDate, meter.todayDate);
  const errors = !r.ok ? r.errors : {};
  const projBill = r.ok ? computeBill(withUnits(inputs, r.projected)).total : 0;
  const soFar = r.ok ? computeBill(withUnits(inputs, r.used)).total : 0;

  return (
    <div>
      <Title>Meter reading tracker</Title>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <Field
          label="Reading at last bill"
          value={meter.last}
          onChange={set("last")}
          limit={METER_LIMIT}
        />
        <Field
          label="Reading today"
          value={meter.today}
          onChange={set("today")}
          limit={METER_LIMIT}
          error={errors.reading}
        />
        <Field
          label="Last bill date"
          type="date"
          value={meter.lastDate}
          onChange={set("lastDate")}
          maxDate={today}
        />
        <Field
          label="Today"
          type="date"
          value={meter.todayDate}
          onChange={set("todayDate")}
          maxDate={today}
          error={errors.date}
        />
      </div>

      {r.ok ? (
        <>
          <div className="mt-5">
            <Hero label="Projected 30-day bill">
              <p className="hero-total">
                <CountUp value={projBill} />
              </p>
              <p className="text-sm font-semibold opacity-80 tabular-nums">
                {fmt(r.projected)} units projected over 30 days
              </p>
            </Hero>
          </div>
          <div className="mt-4">
            <Row label="Used so far" value={`${fmt(r.used, 1)} units in ${r.days} days`} />
            <Row label="Daily average" value={`${fmt(r.daily, 1)} units`} />
            <Row label="Bill so far" value={rs(soFar)} />
            {r.used < 200 && r.projected > 200 && (
              <Row
                label="Cross 200 units in"
                value={`${Math.ceil((200 - r.used) / r.daily)} days`}
              />
            )}
            {r.used >= 200 && (
              <Row label="Over the 200 mark by" value={`${fmt(r.used - 200, 1)} units`} />
            )}
          </div>
          {inputs.mode === "net" && (
            <p className="note" data-testid="meter-net-note">
              Priced at your net-metering average of {rs(withUnits(inputs, 1).rate, 2)} per unit.
              Enter net units (import minus export).
            </p>
          )}
          <button className="btn-primary" onClick={() => onUse(Math.round(r.projected))}>
            Use projected units in calculator
          </button>
        </>
      ) : (
        r.empty && <p className="empty">Enter both readings and dates.</p>
      )}
    </div>
  );
}
