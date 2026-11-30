import type { CapacitorConfig } from "@capacitor/cli";

/**
 * A self-contained Android app: the web build ships inside the APK and is
 * served by Capacitor's local WebView, so there is no server URL and no network
 * needed just to open the app.
 */
const config: CapacitorConfig = {
  appId: "com.bijli.app",
  appName: "bijli.",
  webDir: "dist",
  android: {
    backgroundColor: "#ffffff",
    webContentsDebuggingEnabled: true,
  },
  plugins: {
    SplashScreen: {
      // The branded web splash is the only app splash. Keep the OS launch
      // surface (which matches the same wordmark) but skip Capacitor's extra
      // timed native splash; hideNativeSplash() is a belt-and-braces fallback.
      launchShowDuration: 0,
      backgroundColor: "#ffffff",
      androidScaleType: "CENTER_CROP",
      showSpinner: false,
    },
    SystemBars: {
      // Capacitor injects safe-area insets and keeps the WebView under the
      // system bars; the app's CSS pads the header and tab bar.
      insetsHandling: "css",
      initialViewportFitValueHint: "cover",
      style: "DEFAULT",
    },
  },
};

export default config;
