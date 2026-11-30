import { AnimatePresence, motion } from "framer-motion";
import { ArrowDownRight, ArrowUpRight, RotateCcw, Trash2 } from "lucide-react";
import type { BillMode } from "@/lib/calc";
import { Title, compact, fmt, rs } from "./ui";
import type { HistoryEntry } from "./types";

const MODE_LABEL: Record<BillMode, string> = {
  flat: "Flat rate",
  slab: "Slabs",
  net: "Net metering",
};
/** Bars always take one of six equal slots, so they keep the same width whether 2 or 6 bills are saved. */
const SLOT = { flex: "0 0 calc((100% - 5 * 0.5rem) / 6)" } as const;
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-PK", { day: "numeric", month: "short" });

export function HistoryScreen({
  history,
  onRemove,
  onRestore,
  onClear,
}: {
  history: HistoryEntry[];
  onRemove: (id: string) => void;
  onRestore: (e: HistoryEntry) => void;
  onClear: () => void;
}) {
  const last6 = history.slice(0, 6).reverse();
  const max = Math.max(1, ...last6.map((h) => h.total));
  return (
    <div>
      <Title>History</Title>
      {history.length === 0 ? (
        <p className="empty">No saved bills yet. Calculate one and tap Save.</p>
      ) : (
        <>
          {history.length >= 2 && (
            <div
              className="mt-5"
              role="img"
              aria-label={`Last ${last6.length} saved bills, oldest to newest`}
            >
              <div className="flex h-36 items-end justify-end gap-2 border-b border-border">
                {last6.map((h, i) => (
                  <div key={h.id} className="flex h-full flex-col justify-end" style={SLOT}>
                    <motion.span
                      className="mb-1 text-center text-[10px] font-bold tabular-nums text-muted-foreground"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ delay: 0.25 + i * 0.04 }}
                    >
                      {compact(h.total)}
                    </motion.span>
                    <motion.div
                      className="rounded-t-md bg-foreground"
                      initial={{ height: 0 }}
                      animate={{ height: `${(h.total / max) * 100 * 0.8}%` }}
                      transition={{ type: "spring", stiffness: 160, damping: 24, delay: i * 0.04 }}
                      title={rs(h.total)}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-1.5 flex justify-end gap-2">
                {last6.map((h) => (
                  <span
                    key={h.id}
                    className="text-center text-[10px] font-semibold text-muted-foreground"
                    style={SLOT}
                  >
                    {shortDate(h.date)}
                  </span>
                ))}
              </div>
            </div>
          )}
          <ul className="mt-5">
            <AnimatePresence initial={false}>
              {history.map((h, i) => {
                const older = history[i + 1];
                const diff = older ? h.total - older.total : 0;
                return (
                  <motion.li
                    key={h.id}
                    layout="position"
                    className="overflow-hidden"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, height: 0, marginTop: 0 }}
                    transition={{ duration: 0.25, delay: Math.min(i, 8) * 0.03 }}
                  >
                    <div className="history-item mb-2 !block">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold">
                            {new Date(h.date).toLocaleDateString("en-PK", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                            {h.mode && (
                              <span className="font-medium text-muted-foreground">
                                {" "}
                                · {MODE_LABEL[h.mode]}
                              </span>
                            )}
                          </p>
                          <p className="text-xs tabular-nums text-muted-foreground">
                            {h.units > 0
                              ? `${fmt(h.units, 1)} units × Rs ${fmt(h.rate, 2)}`
                              : h.mode === "net"
                                ? "Net metering · import and export"
                                : "Based on your bill inputs"}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <b className="block font-extrabold tabular-nums">{rs(h.total)}</b>
                          {older && diff !== 0 && (
                            <span
                              className="inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground"
                              title={
                                diff > 0
                                  ? "Higher than the bill before it"
                                  : "Lower than the bill before it"
                              }
                            >
                              {diff > 0 ? (
                                <ArrowUpRight size={12} strokeWidth={2} />
                              ) : (
                                <ArrowDownRight size={12} strokeWidth={2} />
                              )}
                              {rs(Math.abs(diff))}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="mt-1 flex justify-end gap-1">
                        {h.snapshot && (
                          <button
                            className="link-btn"
                            onClick={() => onRestore(h)}
                            aria-label={`Restore bill from ${shortDate(h.date)}`}
                          >
                            <RotateCcw size={14} strokeWidth={1.75} /> Restore
                          </button>
                        )}
                        <button
                          className="link-btn"
                          onClick={() => onRemove(h.id)}
                          aria-label={`Delete bill from ${shortDate(h.date)}`}
                        >
                          <Trash2 size={14} strokeWidth={1.75} /> Delete
                        </button>
                      </div>
                    </div>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
          <button className="btn-outline" onClick={onClear}>
            Clear history
          </button>
        </>
      )}
    </div>
  );
}
