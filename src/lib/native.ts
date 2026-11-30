/**
 * Native Android integration: back button, status bar and printing.
 * Every helper is inert in a desktop browser.
 */
import { App } from "@capacitor/app";
import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle } from "@capacitor/core";
import { SplashScreen } from "@capacitor/splash-screen";

type BillPrintPlugin = {
  print(options: { html: string; jobName?: string }): Promise<void>;
};

const BillPrint = registerPlugin<BillPrintPlugin>("BillPrint");

const backHandlers: Array<() => boolean> = [];

/** Register a back handler. The most recently added handler runs first. */
export function registerAndroidBack(handler: () => boolean): () => void {
  backHandlers.push(handler);
  return () => {
    const index = backHandlers.lastIndexOf(handler);
    if (index >= 0) backHandlers.splice(index, 1);
  };
}

function closeTopLayer(): boolean {
  const layer = document.querySelector<HTMLElement>(
    '[role="dialog"][data-state="open"], [data-radix-popper-content-wrapper] [role="listbox"]',
  );
  if (!layer) return false;
  layer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  return true;
}

let started = false;

/** Called once from main.tsx. */
export async function initNativeChrome(): Promise<void> {
  if (!Capacitor.isNativePlatform() || started) return;
  started = true;

  try {
    await setNativeTheme(document.documentElement.classList.contains("dark"));
  } catch {
    /* status bar is best-effort */
  }

  await App.addListener("backButton", ({ canGoBack }) => {
    for (let i = backHandlers.length - 1; i >= 0; i -= 1) {
      if (backHandlers[i]!()) return;
    }
    if (closeTopLayer()) return;
    if (canGoBack) {
      window.history.back();
      return;
    }
    void App.exitApp();
  });
}

/** Dismiss any Capacitor launch splash left over once the web splash has painted. */
export async function hideNativeSplash(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SplashScreen.hide();
  } catch {
    /* splash is best-effort */
  }
}

export async function setNativeTheme(dark: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    // "Dark" means light icons on a dark background.
    await SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
  } catch {
    /* older WebViews */
  }
}

/** Open Android's print dialog (which also saves a PDF) for the provider bill. */
export async function printBill(html: string, jobName: string): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  await BillPrint.print({ html, jobName });
  return true;
}
