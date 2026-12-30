package com.auris.player;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.util.ArrayDeque;

public final class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQUEST = 4817;
    private static final String EXTRA_WIDGET_ACTION = "com.auris.player.widget_action";

    private final ArrayDeque<String> pendingActions = new ArrayDeque<>();
    private WebView webView;
    private ValueCallback<Uri[]> fileResult;
    private boolean pageLoaded;
    private String allowedHost;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri appUri = Uri.parse(BuildConfig.AURIS_URL);
        allowedHost = appUri.getHost();
        if (allowedHost == null) {
            Toast.makeText(this, "Set a valid AURIS HTTPS URL in the Android build settings.", Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        webView.addJavascriptInterface(new WidgetBridge(), "AurisWidget");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileResult != null) fileResult.onReceiveValue(null);
                fileResult = callback;
                try {
                    startActivityForResult(params.createIntent(), FILE_CHOOSER_REQUEST);
                    return true;
                } catch (Exception e) {
                    fileResult = null;
                    callback.onReceiveValue(null);
                    return false;
                }
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("https".equals(uri.getScheme()) && allowedHost.equalsIgnoreCase(uri.getHost())) {
                    return false;
                }
                if ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())) {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageLoaded = true;
                dispatchPendingActions();
            }
        });
        setContentView(webView);
        webView.loadUrl(BuildConfig.AURIS_URL);
        acceptWidgetAction(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        acceptWidgetAction(intent);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQUEST && fileResult != null) {
            fileResult.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            fileResult = null;
        }
    }

    private void acceptWidgetAction(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra(EXTRA_WIDGET_ACTION);
        if (action == null) return;
        if ("open".equals(action) || "play".equals(action) || "pause".equals(action) || "back".equals(action) || "forward".equals(action)) {
            pendingActions.add(action);
            dispatchPendingActions();
        }
    }

    private void dispatchPendingActions() {
        if (!pageLoaded || webView == null) return;
        while (!pendingActions.isEmpty()) {
            String action = JSONObject.quote(pendingActions.remove());
            webView.evaluateJavascript(
                "(function(a){if(window.AurisNativeWidgetCommand){window.AurisNativeWidgetCommand(a);}else{(window.AurisPendingWidgetActions=window.AurisPendingWidgetActions||[]).push(a);}})(" + action + ");",
                null
            );
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (fileResult != null) fileResult.onReceiveValue(null);
        if (webView != null) {
            webView.stopLoading();
            webView.removeJavascriptInterface("AurisWidget");
            webView.destroy();
        }
        super.onDestroy();
    }

    private final class WidgetBridge {
        @JavascriptInterface
        public String lastBookId() {
            return getSharedPreferences(AurisWidgetProvider.PREFS, MODE_PRIVATE).getString("bookId", "");
        }

        @JavascriptInterface
        public void publish(String json) {
            try {
                JSONObject status = new JSONObject(json);
                getSharedPreferences(AurisWidgetProvider.PREFS, MODE_PRIVATE).edit()
                    .putString("bookId", status.optString("id", ""))
                    .putString("title", status.optString("title", "AURIS"))
                    .putString("author", status.optString("author", ""))
                    .putInt("position", Math.max(0, status.optInt("position", 0)))
                    .putInt("duration", Math.max(0, status.optInt("duration", 0)))
                    .putBoolean("playing", status.optBoolean("playing", false))
                    .apply();
                runOnUiThread(() -> AurisWidgetProvider.updateAll(MainActivity.this));
            } catch (Exception ignored) {
            }
        }
    }
}
