import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import {
  Calculator,
  Gauge,
  History,
  Moon,
  Plug,
  Receipt,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePersist } from "@/hooks/use-persist";
import { computeBill, num, withUnits, type BillInputs } from "@/lib/calc";
import { todayISO } from "@/lib/dates";
import { BILL_LIMITS, clampNumberText } from "@/lib/limits";
import {
  sanitizeBill,
  sanitizeDevices,
  sanitizeHistory,
  sanitizeMeter,
  sanitizeSavedBill,
} from "@/lib/persisted";
import { HISTORY_MAX } from "@/lib/tariff";
import { uid } from "@/lib/utils";
import { hideNativeSplash, setNativeTheme, registerAndroidBack } from "@/lib/native";
import type { CalcPrefill } from "@/lib/fesco";
import logoDark from "@/assets/bijli-logo.png";
import logoLight from "@/assets/bijli-logo-light.png";
import { BillScreen } from "./BillScreen";
import { DevicesScreen } from "./DevicesScreen";
import { HistoryScreen } from "./HistoryScreen";
import { MeterScreen } from "./MeterScreen";
import { MyBillScreen, type SavedBill } from "./MyBillScreen";
import { SplashScreen } from "./SplashScreen";
import { Toast, fmt } from "./ui";
import {
  initialBill,
  type Appliance,
  type BillState,
  type HistoryEntry,
  type MeterState,
  type Notify,
  type ToastMsg,
} from "./types";

/** How long the splash stays up before the calculator fades in. */
const SPLASH_DURATION_MS = 700;

const TABS = ["Calculate", "My bill", "Meter", "Devices", "History"] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, LucideIcon> = {
  "My bill": Receipt,
  Calculate: Calculator,
  Meter: Gauge,
  Devices: Plug,
  History: History,
};

export function toInputs(bill: BillState): BillInputs {
  const n = (k: keyof BillState) => num(bill[k] as string);
  const arrears = n("arrears");
  return {
    mode: bill.mode,
    consumer: bill.consumer,
    wholeAtSlab: bill.wholeAtSlab,
    units: n("units"),
    rate: n("rate"),
    fpa: n("fpa"),
    gst: n("gst"),
    duty: n("duty"),
    load: n("load"),
    fixedPerKw: n("fixedPerKw"),
    other: n("other"),
    surcharge: n("surcharge"),
    qta: n("qta"),
    incomeTax: n("incomeTax"),
    split: bill.split,
    net: {
      importOff: n("importOff"),
      importPeak: n("importPeak"),
      exportOff: n("exportOff"),
      exportPeak: n("exportPeak"),
      offRate: n("offRate"),
      peakRate: n("peakRate"),
    },
    arrears: bill.arrearsCredit ? -arrears : arrears,
  };
}

export function BijliApp() {
  const [tab, setTab] = useState<Tab>("Calculate");
  const [bill, setBill] = usePersist("bijli.bill", initialBill, sanitizeBill);
  const [meter, setMeter] = usePersist<MeterState>(
    "bijli.meter",
    {
      last: "",
      today: "",
      lastDate: "",
      todayDate: "",
    },
    sanitizeMeter,
  );
  const [devices, setDevices] = usePersist<Appliance[]>("bijli.devices", [], sanitizeDevices);
  const [history, setHistory] = usePersist<HistoryEntry[]>("bijli.history", [], sanitizeHistory);
  const [myBill, setMyBill] = usePersist<SavedBill>(
    "bijli.myBill",
    {
      id: "",
      provider: "fesco",
      view: null,
      html: null,
    },
    sanitizeSavedBill,
  );
  const [dark, setDark] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const dir = useRef(0);
  const themeTransitionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  useEffect(
    () => () => {
      if (themeTransitionTimer.current) clearTimeout(themeTransitionTimer.current);
    },
    [],
  );

  // "Today" always starts as the device's local date. Runs after the persisted meter state has loaded.
  const meterLoaded = useRef(false);
  useEffect(() => {
    if (meterLoaded.current) return;
    meterLoaded.current = true;
    const today = todayISO();
    setMeter((m) => ({ ...m, todayDate: today }));
  }, [setMeter]);

  useEffect(() => {
    // The web splash has committed; clear any native launch surface behind it.
    void hideNativeSplash();
    const t = setTimeout(() => setShowSplash(false), SPLASH_DURATION_MS);
    return () => clearTimeout(t);
  }, []);

  const notify: Notify = useCallback(
    (message, action) => setToast({ id: Date.now(), message, ...(action ? { action } : {}) }),
    [],
  );
  const closeToast = useCallback(() => setToast(null), []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    const root = document.documentElement;

    const apply = () => {
      root.classList.toggle("dark", next);
      document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
        m.removeAttribute("media");
        m.setAttribute("content", next ? "#000000" : "#ffffff");
      });
      try {
        localStorage.setItem("bijli.theme", next ? "dark" : "light");
      } catch {
        /* private mode */
      }
      void setNativeTheme(next);
    };

    // A view transition crossfades the whole page on the compositor; the
    // class-based fallback repaints every element with a short transition.
    const doc = document as Document & {
      startViewTransition?: (update: () => void) => { finished: Promise<void> };
    };
    if (doc.startViewTransition) {
      doc.startViewTransition(apply);
      return;
    }
    if (themeTransitionTimer.current) clearTimeout(themeTransitionTimer.current);
    root.classList.add("theme-transition");
    apply();
    themeTransitionTimer.current = setTimeout(() => {
      root.classList.remove("theme-transition");
      themeTransitionTimer.current = null;
    }, 320);
  };

  const inputs = toInputs(bill);
  const units = num(bill.units);
  const result = computeBill(inputs);

  const go = (t: Tab) => {
    dir.current = Math.sign(TABS.indexOf(t) - TABS.indexOf(tab));
    setTab(t);
    mainRef.current?.scrollTo({ top: 0 });
  };

  // Android back: leave the bill copy/dropdown first (handled by their owners),
  // then return to Calculate, then leave the app.
  const tabRef = useRef(tab);
  tabRef.current = tab;
  useEffect(
    () =>
      registerAndroidBack(() => {
        if (tabRef.current === "Calculate") return false;
        dir.current = -1;
        setTab("Calculate");
        mainRef.current?.scrollTo({ top: 0 });
        return true;
      }),
    [],
  );

  const useUnits = (u: number) => {
    const units = clampNumberText(
      String(Number.isFinite(u) ? Math.max(0, u) : 0),
      BILL_LIMITS.units,
    );
    if (bill.mode === "net") {
      const rate = clampNumberText(String(withUnits(inputs, u).rate), BILL_LIMITS.rate);
      setBill((b) => ({ ...b, mode: "flat", units, rate }));
      notify(`Switched to flat rate at your net average of Rs ${fmt(Number(rate), 2)}/unit`);
    } else {
      setBill((b) => ({ ...b, units }));
    }
    go("Calculate");
  };

  const fromBill = (p: CalcPrefill) => {
    setBill(() => sanitizeBill({ ...initialBill, ...p }));
    go("Calculate");
    notify("Calculator filled in from your bill");
  };

  const save = () =>
    setHistory((h) =>
      [
        {
          id: uid(),
          date: new Date().toISOString(),
          units: result.units,
          rate: inputs.mode === "flat" ? inputs.rate : result.effectiveRate,
          total: result.total,
          mode: bill.mode,
          snapshot: bill,
        },
        ...h,
      ].slice(0, HISTORY_MAX),
    );

  const resetBill = () => {
    const prev = bill;
    setBill(() => initialBill);
    notify("Fields reset", { label: "Undo", run: () => setBill(() => prev) });
  };

  const removeHistory = (id: string) => {
    const at = history.findIndex((h) => h.id === id);
    const gone = history[at];
    if (!gone) return;
    setHistory((h) => h.filter((x) => x.id !== id));
    notify("Bill deleted", {
      label: "Undo",
      run: () => setHistory((h) => [...h.slice(0, at), gone, ...h.slice(at)]),
    });
  };

  const clearHistory = () => {
    const prev = history;
    setHistory([]);
    notify(`Cleared ${prev.length} saved ${prev.length === 1 ? "bill" : "bills"}`, {
      label: "Undo",
      run: () => setHistory(prev),
    });
  };

  const restore = (e: HistoryEntry) => {
    if (!e.snapshot) return;
    setBill(() => sanitizeBill(e.snapshot));
    go("Calculate");
    notify(
      `Restored bill from ${new Date(e.date).toLocaleDateString("en-PK", { day: "numeric", month: "short" })}`,
    );
  };

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>{showSplash && <SplashScreen />}</AnimatePresence>
      <div className="app-shell">
        <header className="app-header">
          <div className="brand-lockup" aria-label="Bijli">
            <img src={logoDark} alt="Bijli" className="brand-logo dark:hidden" />
            <img src={logoLight} alt="" aria-hidden className="brand-logo hidden dark:block" />
          </div>
          <button
            className="icon-btn theme-toggle"
            onClick={toggleTheme}
            aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
          >
            <AnimatePresence initial={false} mode="wait">
              <motion.span
                key={dark ? "sun" : "moon"}
                className="grid place-items-center"
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                transition={{ duration: 0.14, ease: "easeOut" }}
              >
                {dark ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}
              </motion.span>
            </AnimatePresence>
          </button>
        </header>

        <main ref={mainRef} className="app-main">
          <motion.div
            key={tab}
            initial={{ opacity: 0, x: dir.current * 18, y: dir.current ? 0 : 10 }}
            animate={{ opacity: 1, x: 0, y: 0 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
          >
            {tab === "My bill" && (
              <MyBillScreen
                saved={myBill}
                setSaved={setMyBill}
                onCalculate={fromBill}
                notify={notify}
              />
            )}
            {tab === "Calculate" && (
              <BillScreen
                bill={bill}
                setBill={setBill}
                result={result}
                units={result.units}
                arrears={inputs.arrears}
                onSave={save}
                onReset={resetBill}
              />
            )}
            {tab === "Meter" && (
              <MeterScreen meter={meter} setMeter={setMeter} inputs={inputs} onUse={useUnits} />
            )}
            {tab === "Devices" && (
              <DevicesScreen list={devices} setList={setDevices} inputs={inputs} onUse={useUnits} />
            )}
            {tab === "History" && (
              <HistoryScreen
                history={history}
                onRemove={removeHistory}
                onRestore={restore}
                onClear={clearHistory}
              />
            )}
          </motion.div>
        </main>

        <Toast toast={toast} onClose={closeToast} />

        <nav className="tabbar" aria-label="Sections">
          {TABS.map((t) => {
            const Icon = TAB_ICON[t];
            const on = t === tab;
            return (
              <button
                key={t}
                className={`tab ${on ? "tab-on" : ""}`}
                aria-current={on ? "page" : undefined}
                onClick={() => go(t)}
              >
                {on && (
                  <motion.span
                    layoutId="tab-indicator"
                    className="tab-indicator"
                    aria-hidden="true"
                    transition={{ type: "spring", stiffness: 500, damping: 38 }}
                  />
                )}
                <Icon size={20} strokeWidth={on ? 2 : 1.5} aria-hidden />
                <span>{t}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </MotionConfig>
  );
}
