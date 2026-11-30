import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import { BijliApp } from "@/components/bijli/BijliApp";
import { initNativeChrome } from "@/lib/native";
import "./styles.css";

// The Android app ships every asset inside the APK. The service worker is only
// useful when the same build is opened as a website.
if (!Capacitor.isNativePlatform() && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

void initNativeChrome();

createRoot(document.getElementById("root")!).render(<BijliApp />);
