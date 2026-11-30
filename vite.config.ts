import { defineConfig, type ProxyOptions } from "vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Only used while testing in a desktop browser. The Android app talks to PITC
 * through Capacitor's native HTTP bridge (no CORS, real cookies), so the
 * shipped APK never needs this proxy.
 */
const providerProxy: Record<string, ProxyOptions> = {
  "/pitc": {
    target: "https://bill.pitc.com.pk",
    changeOrigin: true,
    secure: true,
    rewrite: (path) => path.replace(/^\/pitc/, ""),
    cookieDomainRewrite: { "*": "" },
    // After a successful search PITC redirects to /fescobill/general.
    // Keep that redirect inside the proxy so the browser follows it too.
    configure: (proxy) => {
      proxy.on("proxyRes", (proxyRes) => {
        const location = proxyRes.headers.location;
        if (!location) return;
        try {
          const target = new URL(location, "https://bill.pitc.com.pk");
          if (target.hostname === "bill.pitc.com.pk") {
            proxyRes.headers.location = `/pitc${target.pathname}${target.search}`;
          }
        } catch {
          /* leave unusual redirects alone */
        }
      });
    },
  },
  // The CAPTCHA-free reference-number route used by the app.
  "/ccms": {
    target: "https://ccms.pitc.com.pk",
    changeOrigin: true,
    secure: true,
    rewrite: (path) => path.replace(/^\/ccms/, ""),
    cookieDomainRewrite: { "*": "" },
  },
};

// A plain client-side SPA. Everything the app needs
// ships in the bundle, so the Android WebView never needs a server.
export default defineConfig({
  plugins: [tailwindcss(), viteReact()],
  server: {
    // Windows can briefly lock large archives and GIFs while they are copied;
    // watching them crashes the dev server with EBUSY.
    watch: {
      ignored: ["**/*.rar", "**/*.zip", "**/*.gif", "**/android/**", "**/dist/**"],
    },
    proxy: providerProxy,
  },
  // `vite preview` serves the real production bundle; it needs the same proxy
  // so a built app can be exercised against the live provider.
  preview: { proxy: providerProxy },
  resolve: {
    tsconfigPaths: true,
    dedupe: ["react", "react-dom"],
  },
  build: {
    target: "es2022",
    assetsInlineLimit: 4096,
  },
});
