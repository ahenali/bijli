import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { clampNumberText, maxLengthFor, type NumberLimit } from "@/lib/limits";
import type { ToastMsg } from "./types";

export const rs = (n: number, d = 0) =>
  "Rs " + n.toLocaleString("en-PK", { maximumFractionDigits: d, minimumFractionDigits: d });
export const fmt = (n: number, d = 0) => n.toLocaleString("en-PK", { maximumFractionDigits: d });
/** 16892 -> "16.9k". Used where space is tight (chart labels). */
export const compact = (n: number) =>
  Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n));

/**
 * Numbers that settle instead of snapping. A plain requestAnimationFrame tween:
 * no spring solver, and it stops the moment the value stops changing, so typing
 * in the calculator stays smooth on a phone.
 */
export function CountUp({ value, prefix = "Rs " }: { value: number; prefix?: string }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(value);
  const from = useRef(value);

  useEffect(() => {
    const delta = value - from.current;
    if (reduce || Math.abs(delta) < 0.5) {
      from.current = value;
      setShown(value);
      return;
    }
    const origin = from.current;
    const start = performance.now();
    let raf = 0;
    const tick = () => {
      const t = Math.min(1, Math.max(0, (performance.now() - start) / 220));
      const eased = 1 - (1 - t) * (1 - t) * (1 - t);
      const current = origin + delta * eased;
      from.current = current;
      setShown(current);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduce]);

  return (
    <>
      {prefix}
      {Math.round(shown).toLocaleString("en-PK")}
    </>
  );
}

export function Hero({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="hero">
      <p className="text-sm font-semibold opacity-60">{label}</p>
      {children}
    </section>
  );
}

const SEG_OPACITY = [1, 0.6, 0.35, 0.18];

/** Proportional bar with a legend whose swatches match the segments. */
export function SegBar({ parts }: { parts: { label: string; value: number }[] }) {
  const sum = parts.reduce((a, b) => a + b.value, 0) || 1;
  return (
    <>
      <div className="mt-4 flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {parts.map((p, i) => (
          <i
            key={p.label}
            className="seg-bar-part"
            style={{ flexGrow: Math.max(p.value / sum, 0.0001), opacity: SEG_OPACITY[i] }}
          />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-semibold">
        {parts.map((p, i) => (
          <li
            key={p.label}
            className="flex items-center gap-1.5 transition-opacity duration-300"
            style={{ opacity: p.value > 0 ? 0.8 : 0.3 }}
          >
            <i
              className="block h-2 w-2 rounded-full bg-background"
              style={{ opacity: SEG_OPACITY[i] }}
              aria-hidden
            />
            {p.label}
            <span className="tabular-nums opacity-60">{Math.round((p.value / sum) * 100)}%</span>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Field({
  label,
  value,
  onChange,
  readOnly,
  error,
  type = "text",
  inputMode = "decimal",
  clean,
  enterKeyHint = "done",
  onEnter,
  limit,
  maxLength,
  maxDate,
}: {
  label: string;
  value: string;
  onChange?: (v: string) => void;
  readOnly?: boolean;
  error?: string | undefined;
  type?: string;
  inputMode?: "decimal" | "numeric" | "none";
  /** Sanitise what was typed or pasted instead of rejecting it (e.g. strip spaces and dashes from an ID). */
  clean?: (v: string) => string;
  enterKeyHint?: "done" | "go" | "search" | "next";
  /** Run this when the keyboard's action key is pressed instead of just closing it. */
  onEnter?: () => void;
  /** Numeric ceiling for this field. Also sets `maxLength` from the field's precision. */
  limit?: NumberLimit;
  /** Hard character cap for non-numeric fields. */
  maxLength?: number;
  /** Latest date a picker will accept (YYYY-MM-DD). */
  maxDate?: string;
}) {
  const isDate = type === "date";
  const numericLimit = isDate ? undefined : limit;
  return (
    <div className="flex min-w-0 flex-col">
      <label
        className={`field flex-1 ${error ? "field-error" : ""} ${readOnly ? "field-readonly" : ""}`}
      >
        <span className="field-label">{label}</span>
        <input
          className="field-input"
          type={type}
          inputMode={isDate ? undefined : inputMode}
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint={enterKeyHint}
          maxLength={numericLimit ? maxLengthFor(numericLimit) : maxLength}
          max={isDate ? maxDate : undefined}
          aria-invalid={error ? true : undefined}
          value={value}
          readOnly={readOnly}
          onFocus={(e) => {
            if (isDate || readOnly) return;
            // Select-all is a mouse convenience. On a touchscreen the delayed
            // select() can land after the first keystroke and delete it, which
            // is why typing an ID sometimes "didn't take" the first time.
            if (window.matchMedia?.("(pointer: coarse)").matches) return;
            const el = e.currentTarget;
            requestAnimationFrame(() => {
              if (document.activeElement === el) el.select();
            });
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (onEnter) onEnter();
            else e.currentTarget.blur();
          }}
          onChange={(e) => {
            const v = clean ? clean(e.target.value) : e.target.value;
            if (isDate) return onChange?.(v);
            if (numericLimit) {
              if (v !== "" && !/^\d*\.?\d*$/.test(v)) return;
              return onChange?.(clampNumberText(v, numericLimit));
            }
            if (v === "" || /^\d*\.?\d*$/.test(v)) onChange?.(v);
          }}
        />
      </label>
      <AnimatePresence initial={false}>
        {error && (
          <motion.p
            role="alert"
            className="overflow-hidden px-1 pt-1.5 text-xs font-semibold text-foreground"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            {error}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Segmented<T extends string>({
  id,
  options,
  value,
  onChange,
  label,
}: {
  id: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label?: string;
}) {
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.value === value);
    const next = options[(i + step + options.length) % options.length];
    if (!next) return;
    onChange(next.value);
    // currentTarget is cleared once the handler returns, so grab the group first.
    const group = e.currentTarget;
    requestAnimationFrame(() => group.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
  };
  return (
    <div className="seg" role="radiogroup" aria-label={label} onKeyDown={onKey}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            className="seg-btn"
            onClick={() => onChange(o.value)}
          >
            {on && (
              <motion.span
                layoutId={id}
                className="absolute inset-0 rounded-[11px] bg-foreground"
                transition={{ type: "spring", stiffness: 500, damping: 38 }}
              />
            )}
            <span
              className={`relative transition-colors ${on ? "text-background" : "text-muted-foreground"}`}
            >
              {o.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function Row({
  label,
  value,
  strong,
  dim,
}: {
  label: ReactNode;
  value: ReactNode;
  strong?: boolean;
  dim?: boolean;
}) {
  return (
    <div className={`row ${strong ? "row-strong" : ""} ${dim ? "row-dim" : ""}`}>
      <span className={strong ? "font-semibold text-foreground" : "text-muted-foreground"}>
        {label}
      </span>
      <b className="font-extrabold tabular-nums">{value}</b>
    </div>
  );
}

export const H2 = ({ children }: { children: ReactNode }) => (
  <h2 className="section-title">{children}</h2>
);
export const Title = ({ children }: { children: ReactNode }) => (
  <h1 className="mt-2 text-2xl font-extrabold">{children}</h1>
);

/** One toast at a time, above the tab bar. Optional action (Undo / View). */
export function Toast({ toast, onClose }: { toast: ToastMsg | null; onClose: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onClose, toast.action ? 5000 : 2600);
    return () => clearTimeout(t);
  }, [toast, onClose]);
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {/* "wait": a new toast appears only after the old one has left, so two Undo buttons never coexist. */}
      <AnimatePresence mode="wait">
        {toast && (
          <motion.div
            key={toast.id}
            className="toast"
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98, pointerEvents: "none" }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
          >
            <span className="min-w-0 flex-1 truncate">{toast.message}</span>
            {toast.action && (
              <button
                className="toast-action"
                onClick={() => {
                  toast.action?.run();
                  onClose();
                }}
              >
                {toast.action.label}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
