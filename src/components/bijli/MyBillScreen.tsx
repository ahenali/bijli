import { AnimatePresence, motion } from "framer-motion";
import { Printer, RefreshCw, Share2, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  BILL_PROVIDERS,
  BillError,
  ERROR_COPY,
  fetchBillWithDocument,
  isBillProvider,
  isValidBillNumber,
  providerLabel,
  shareText,
  toCalculatorFromView,
  type BillProvider,
  type BillView,
  type CalcPrefill,
} from "@/lib/fesco";
import {
  startPitcBillSession,
  type BillStage,
  type PitcBillSession,
} from "@/lib/bill/provider";
import { printBill, registerAndroidBack } from "@/lib/native";
import { BillReport } from "./BillReport";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Field, Title } from "./ui";
import type { Notify } from "./types";

export type SavedBill = {
  id: string;
  provider: BillProvider;
  view: BillView | null;
  /** Official PITC bill HTML, fetched only after the user solves CAPTCHA. */
  html?: string | null;
};

const STAGE_LABEL: Record<BillStage, string> = {
  connecting: "Contacting your provider",
  reading: "Reading your bill",
  "loading-captcha": "Loading the security check",
  verifying: "Checking the code",
};

function isOfficialPitcHtml(html: string | null | undefined): html is string {
  return Boolean(html && html.includes("a4-container") && !html.includes("PITC CCMS"));
}

function Loading({ stage, onCancel }: { stage: BillStage; onCancel: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 12_000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div aria-busy="true" data-testid="loading">
      <div className="card">
        <div className="indeterminate" />
        <p className="mt-4 min-h-6 text-[15px] font-bold" role="status" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={slow ? "slow" : stage}
              className="block"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
            >
              {slow ? "Still working. The provider's site can be slow" : STAGE_LABEL[stage]}…
            </motion.span>
          </AnimatePresence>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Everything runs on your phone. The provider can be slow, and you can cancel at any time.
        </p>
        <button className="btn-ghost !mx-0 !mt-2 !px-0" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <div className="skeleton mt-4 h-44" />
      <div className="skeleton mt-4 h-24" />
    </div>
  );
}

export function MyBillScreen({
  saved,
  setSaved,
  onCalculate,
  notify,
}: {
  saved: SavedBill;
  setSaved: (v: SavedBill) => void;
  onCalculate: (p: CalcPrefill) => void;
  notify: Notify;
}) {
  const [input, setInput] = useState(saved.id);
  const [provider, setProvider] = useState<BillProvider>(saved.provider ?? "fesco");
  const [billHtml, setBillHtml] = useState<string | null>(saved.html ?? null);
  const [showBillHtml, setShowBillHtml] = useState(false);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [stage, setStage] = useState<BillStage>("connecting");
  const [error, setError] = useState<BillError | null>(null);
  const [captchaOpen, setCaptchaOpen] = useState(false);
  const [captchaImg, setCaptchaImg] = useState<string | null>(null);
  const [captchaCode, setCaptchaCode] = useState("");
  const [captchaBusy, setCaptchaBusy] = useState(false);
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const captchaSession = useRef<PitcBillSession | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const billFrame = useRef<HTMLIFrameElement>(null);
  const view = saved.view;
  const calculator = view?.calculator ?? (view ? toCalculatorFromView(view) : null);

  const lastSyncedId = useRef(saved.id);
  useEffect(() => {
    if (saved.id === lastSyncedId.current) return;
    lastSyncedId.current = saved.id;
    setInput(saved.id);
    setProvider(saved.provider ?? "fesco");
    setBillHtml(saved.html ?? null);
  }, [saved.id, saved.provider, saved.html]);
  useEffect(() => () => ctl.current?.abort(), []);

  const digits = input.replace(/\D/g, "");
  const valid = isValidBillNumber(digits);

  const run = async (number: string, company = provider) => {
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setStatus("loading");
    setError(null);
    setStage("connecting");
    try {
      const { view: nextView, billHtml: officialBillHtml } = await fetchBillWithDocument(number, {
        signal: c.signal,
        provider: company,
        onStage: setStage,
      });
      setProvider(company);
      const nextHtml = isOfficialPitcHtml(officialBillHtml) ? officialBillHtml : null;
      setBillHtml(nextHtml);
      setShowBillHtml(false);
      setSaved({ id: number, provider: company, view: nextView, html: nextHtml });
      setStatus("idle");
    } catch (e) {
      const err = e instanceof BillError ? e : new BillError("upstream", String(e));
      if (err.kind === "cancelled") return setStatus("idle");
      if (view) {
        setStatus("idle");
        notify(`Couldn't refresh: ${ERROR_COPY[err.kind].title}`);
      } else {
        setError(err);
        setStatus("error");
      }
    }
  };

  const cancel = () => ctl.current?.abort();

  const forget = () => {
    const prev = saved;
    setSaved({ id: "", provider: "fesco", view: null, html: null });
    setInput("");
    setProvider("fesco");
    setBillHtml(null);
    setShowBillHtml(false);
    setStatus("idle");
    notify("Saved bill removed", {
      label: "Undo",
      run: () => {
        setSaved(prev);
        setInput(prev.id);
        setBillHtml(isOfficialPitcHtml(prev.html) ? prev.html : null);
      },
    });
  };

  const share = async () => {
    if (!view) return;
    const text = shareText(view);
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        notify("Summary copied");
      }
    } catch {
      /* share sheet dismissed */
    }
  };

  const print = async () => {
    if (!billHtml) {
      notify("The bill copy isn't ready to print yet.");
      return;
    }
    try {
      if (await printBill(billHtml, `${providerLabel(view?.company ?? provider)} bill`)) return;
    } catch {
      /* fall back to the WebView print path */
    }
    const win = billFrame.current?.contentWindow;
    if (win) win.print();
    else notify("The bill copy isn't ready to print yet.");
  };

  useEffect(() => {
    if (!showBillHtml) return;
    return registerAndroidBack(() => {
      setShowBillHtml(false);
      return true;
    });
  }, [showBillHtml]);

  useEffect(() => {
    if (!captchaOpen) return;
    return registerAndroidBack(() => {
      setCaptchaOpen(false);
      return true;
    });
  }, [captchaOpen]);

  const openOfficialBill = async () => {
    if (isOfficialPitcHtml(billHtml)) {
      setShowBillHtml(true);
      return;
    }
    const ref = saved.id.replace(/\D/g, "");
    if (!/^\d{14}$/.test(ref)) {
      notify("Refresh your bill first.");
      return;
    }
    setCaptchaCode("");
    setCaptchaError(null);
    setCaptchaImg(null);
    setCaptchaBusy(true);
    setCaptchaOpen(true);
    try {
      const session = await startPitcBillSession({
        company: saved.provider ?? provider,
        referenceNo: ref,
      });
      captchaSession.current = session;
      setCaptchaImg(session.captchaDataUrl);
    } catch (e) {
      const err = e instanceof BillError ? e : new BillError("upstream", String(e));
      setCaptchaError(ERROR_COPY[err.kind]?.body || err.message);
    } finally {
      setCaptchaBusy(false);
    }
  };

  const refreshCaptcha = async () => {
    const session = captchaSession.current;
    if (!session) return;
    setCaptchaBusy(true);
    setCaptchaError(null);
    try {
      const img = await session.refresh();
      setCaptchaImg(img);
      setCaptchaCode("");
    } catch (e) {
      const err = e instanceof BillError ? e : new BillError("upstream", String(e));
      setCaptchaError(ERROR_COPY[err.kind]?.body || err.message);
    } finally {
      setCaptchaBusy(false);
    }
  };

  const submitCaptcha = async () => {
    const session = captchaSession.current;
    if (!session) return;
    setCaptchaBusy(true);
    setCaptchaError(null);
    try {
      const payload = await session.submit(captchaCode);
      const html = typeof payload.bill_html === "string" ? payload.bill_html : null;
      if (!html) throw new BillError("upstream", "The provider did not return a bill copy.");
      setBillHtml(html);
      setSaved({ ...saved, html });
      setCaptchaOpen(false);
      setShowBillHtml(true);
      setCaptchaCode("");
    } catch (e) {
      const err = e instanceof BillError ? e : new BillError("upstream", String(e));
      if (err.kind === "blocked") {
        setCaptchaError("That code didn't match. Try the new image.");
        try {
          const img = await session.refresh();
          setCaptchaImg(img);
          setCaptchaCode("");
        } catch {
          /* keep the error visible */
        }
      } else {
        setCaptchaError(ERROR_COPY[err.kind]?.body || err.message);
      }
    } finally {
      setCaptchaBusy(false);
    }
  };

  const fetched = view
    ? new Date(view.fetchedAt).toLocaleString("en-PK", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      })
    : "";

  return (
    <div>
      <Title>My bill</Title>

      {!view && status !== "loading" && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
        >
          <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
            Enter your 14-digit reference number to get a fast bill summary from CCMS.
          </p>
          <div className="mt-5">
            <label htmlFor="bill-provider-trigger" className="field-label mb-1.5 px-1">
              Electricity provider
            </label>
            <Select
              value={provider}
              onValueChange={(value) => {
                if (isBillProvider(value)) setProvider(value);
              }}
            >
              <SelectTrigger
                id="bill-provider-trigger"
                aria-label="Electricity provider"
                className="h-auto min-h-[60px] rounded-[18px] border-[1.5px] border-transparent bg-card px-3.5 py-2.5 text-left shadow-none focus:border-foreground focus:ring-0"
              >
                <SelectValue>
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="grid h-9 min-w-[58px] shrink-0 place-items-center rounded-[11px] border border-border px-2 text-xs font-extrabold tracking-wide text-foreground">
                      {providerLabel(provider)}
                    </span>
                    <span className="min-w-0 truncate text-[13px] font-semibold text-foreground">
                      {BILL_PROVIDERS.find((item) => item.code === provider)?.name}
                    </span>
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent className="max-h-[min(55dvh,460px)] w-[var(--radix-select-trigger-width)] rounded-[18px] border-border bg-popover p-1.5 shadow-xl">
                <SelectGroup>
                  <SelectLabel className="px-3 py-2 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                    PITC electricity providers
                  </SelectLabel>
                  {BILL_PROVIDERS.map((item) => (
                    <SelectItem
                      key={item.code}
                      value={item.code}
                      className="min-h-12 cursor-pointer rounded-[12px] py-2 pl-3 pr-9 focus:bg-foreground focus:text-background"
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <span className="grid h-8 min-w-[58px] shrink-0 place-items-center rounded-[10px] border border-current px-2 text-[11px] font-extrabold tracking-wide">
                          {item.label}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-semibold">
                            {item.name}
                          </span>
                          <span className="block text-[10px] opacity-60">Electricity provider</span>
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) void run(digits, provider);
            }}
          >
            <div className="mt-5">
              <Field
                label="Reference number"
                value={input}
                onChange={setInput}
                clean={(v) => v.replace(/\D/g, "").slice(0, 14)}
                inputMode="numeric"
                enterKeyHint="go"
                onEnter={() => {
                  if (valid) void run(digits, provider);
                }}
                error={
                  input && !valid && digits.length > 0
                    ? "Reference numbers are 14 digits"
                    : undefined
                }
              />
            </div>
            <p className="note !mt-2 px-1" data-testid="id-hint">
              14-digit reference number · fast CCMS lookup, no security check.
            </p>
            <button className="btn-primary" type="submit" disabled={!valid}>
              Show my bill
            </button>
          </form>
          <p className="note text-center">
            The summary comes from CCMS. To view the full official bill, you&apos;ll solve the
            provider&apos;s security check when you open it.
          </p>
        </motion.div>
      )}

      {status === "error" && error && (
        <motion.div
          className="card mt-4"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          role="alert"
          data-testid="bill-error"
        >
          <p className="font-bold">{ERROR_COPY[error.kind].title}</p>
          <p className="mt-1 text-sm text-muted-foreground">{ERROR_COPY[error.kind].body}</p>
          {ERROR_COPY[error.kind].retry && valid && (
            <button className="btn-outline !mt-4" onClick={() => run(digits)}>
              Try again
            </button>
          )}
        </motion.div>
      )}

      {status === "loading" && (
        <div className="mt-4">
          <Loading stage={stage} onCancel={cancel} />
        </div>
      )}

      {view && (
        <>
          <div className="mt-1 flex min-h-11 items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground" data-testid="fetched-at">
              Updated {fetched}
            </p>
            <button
              className="link-btn !px-2"
              onClick={() => run(saved.id, saved.provider)}
              disabled={status === "loading"}
            >
              <RefreshCw
                size={14}
                strokeWidth={1.75}
                className={status === "loading" ? "animate-spin" : ""}
              />{" "}
              Refresh
            </button>
          </div>
          <div className="mb-4">
            <button
              className="btn-primary"
              disabled={!calculator}
              onClick={() => {
                if (calculator) onCalculate(calculator);
              }}
            >
              Try changes in the calculator
            </button>
            {!calculator && (
              <p className="note mt-2">
                This bill doesn&apos;t include enough usage and rate details to prefill the
                calculator.
              </p>
            )}
          </div>
          <div
            className={
              status === "loading"
                ? "pointer-events-none opacity-50 transition-opacity"
                : "transition-opacity"
            }
          >
            <BillReport view={view} notify={notify} />
          </div>

          <section className="card mt-4" data-testid="official-bill">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-extrabold">Official bill</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  View the full official bill from {providerLabel(view.company)}. You&apos;ll enter
                  the security code shown by the provider.
                </p>
              </div>
              <button className="link-btn shrink-0" onClick={() => void openOfficialBill()}>
                View bill
              </button>
            </div>
          </section>

          <Dialog open={captchaOpen} onOpenChange={setCaptchaOpen}>
            <DialogContent className="max-w-[min(92vw,420px)] rounded-[24px] border-border bg-background p-5">
              <DialogTitle className="text-base font-extrabold">Security check</DialogTitle>
              <DialogDescription className="text-xs">
                Enter the code from {providerLabel(saved.provider ?? provider)} to load the official
                bill. The code is checked by the provider.
              </DialogDescription>
              <div className="mt-3">
                {captchaImg ? (
                  <img
                    src={captchaImg}
                    alt="Security code"
                    className="h-16 w-auto rounded-md border border-border bg-white"
                  />
                ) : (
                  <div className="skeleton h-16 w-48" />
                )}
                <button
                  type="button"
                  className="link-btn mt-2 !px-0"
                  onClick={() => void refreshCaptcha()}
                  disabled={captchaBusy}
                >
                  Refresh code
                </button>
                <label className="field-label mt-3 mb-1.5 block px-1" htmlFor="pitc-captcha-input">
                  Code from image
                </label>
                <input
                  id="pitc-captcha-input"
                  className="field-input"
                  value={captchaCode}
                  onChange={(e) => setCaptchaCode(e.target.value.replace(/\s+/g, ""))}
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="go"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && captchaCode.trim() && !captchaBusy) {
                      e.preventDefault();
                      void submitCaptcha();
                    }
                  }}
                />
                {captchaError && (
                  <p className="mt-2 text-xs text-red-500" role="alert">
                    {captchaError}
                  </p>
                )}
                <button
                  className="btn-primary mt-4"
                  onClick={() => void submitCaptcha()}
                  disabled={captchaBusy || !captchaCode.trim()}
                >
                  {captchaBusy ? "Checking…" : "View official bill"}
                </button>
              </div>
            </DialogContent>
          </Dialog>

          <Dialog open={showBillHtml} onOpenChange={setShowBillHtml}>
            <DialogContent
              id="official-bill-copy"
              className="bill-copy-dialog fixed inset-0 left-0 top-0 flex h-[100dvh] max-h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 bg-background p-0 sm:rounded-none"
            >
              <header className="bill-copy-header flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 pb-3 pr-14">
                <div className="min-w-0">
                  <DialogTitle className="truncate text-base font-extrabold">
                    Official bill
                  </DialogTitle>
                  <DialogDescription className="mt-1 text-xs">
                    Official bill copy from {providerLabel(view.company)}. Swipe to view the full
                    page.
                  </DialogDescription>
                </div>
                <button className="link-btn shrink-0" onClick={() => void print()}>
                  <span className="inline-flex items-center justify-center gap-2">
                    <Printer size={16} strokeWidth={1.75} /> Print / Save PDF
                  </span>
                </button>
              </header>
              <iframe
                ref={billFrame}
                title={`${providerLabel(view.company)} official bill`}
                className="min-h-0 w-full flex-1 border-0 bg-white"
                sandbox="allow-same-origin allow-modals"
                referrerPolicy="no-referrer"
                srcDoc={billHtml ?? ""}
              />
            </DialogContent>
          </Dialog>

          {status === "loading" && (
            <div className="mt-3">
              <div className="indeterminate" />
              <button className="btn-ghost" onClick={cancel}>
                Cancel
              </button>
            </div>
          )}
          <div className="mt-6">
            <button className="btn-outline" onClick={share}>
              <span className="inline-flex items-center justify-center gap-2">
                <Share2 size={16} strokeWidth={1.75} /> Share summary
              </span>
            </button>
            <button className="btn-ghost" onClick={forget}>
              <Trash2 size={15} strokeWidth={1.75} /> Remove saved bill
            </button>
          </div>
        </>
      )}
    </div>
  );
}
