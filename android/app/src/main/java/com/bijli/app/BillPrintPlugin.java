package com.bijli.app;

import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Prints the provider's official bill copy (or saves it as a PDF) through the
 * Android system print dialog. A WebView has no print UI of its own, so the
 * bill markup is rendered off-screen and handed to PrintManager.
 */
@CapacitorPlugin(name = "BillPrint")
public class BillPrintPlugin extends Plugin {

    @PluginMethod
    public void print(final PluginCall call) {
        final String html = call.getString("html", "");
        final String jobName = call.getString("jobName", "Bijli bill");

        if (html == null || html.isEmpty()) {
            call.reject("Nothing to print");
            return;
        }

        getBridge().executeOnMainThread(
            () -> {
                try {
                    final WebView webView = new WebView(getContext());
                    webView.setWebViewClient(
                        new WebViewClient() {
                            private boolean printed = false;

                            @Override
                            public void onPageFinished(WebView view, String url) {
                                if (printed) return;
                                printed = true;
                                // Let the provider's styles and images settle first.
                                view.postDelayed(
                                    () -> {
                                        try {
                                            PrintManager printManager =
                                                (PrintManager) getContext().getSystemService(Context.PRINT_SERVICE);
                                            PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(jobName);
                                            printManager.print(
                                                jobName,
                                                adapter,
                                                new PrintAttributes.Builder().build()
                                            );
                                            call.resolve();
                                        } catch (Exception e) {
                                            call.reject("Print failed", e);
                                        }
                                    },
                                    500
                                );
                            }
                        }
                    );
                    // The bill copy keeps the provider's own stylesheets.
                    webView.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
                    webView.getSettings().setJavaScriptEnabled(false);
                    webView.loadDataWithBaseURL("https://bill.pitc.com.pk/", html, "text/html", "utf-8", null);
                } catch (Exception e) {
                    call.reject("Print failed", e);
                }
            }
        );
    }
}
