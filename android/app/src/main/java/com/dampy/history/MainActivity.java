package com.dampy.history;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.ConsoleMessage;
import android.webkit.ValueCallback;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Shows the DAMPY web app, which is bundled inside the APK under assets/www.
 *
 * The files are served from https://appassets.androidplatform.net (a host reserved
 * for this purpose) so the page behaves like the website: localStorage, fetch to the
 * book catalogues and the clipboard all work. Links to other sites open in the
 * phone's browser.
 */
public class MainActivity extends Activity {

    static final String APP_HOST = "appassets.androidplatform.net";
    static final String START_URL = "https://" + APP_HOST + "/index.html";
    private static final String TAG = "DampyWeb";
    private static final int MAX_EXPORT_BYTES = 128 * 1024 * 1024;
    private static final int REQUEST_SAVE_FILE = 4201;
    private static final int REQUEST_PICK_FILES = 4202;
    private static final String DEFAULT_BACKGROUND = "#0B0F17";

    private WebView webView;
    private static final String STAGED_EXPORT_PREFIX = "dampy-out-";
    private static final long STAGED_EXPORT_TTL = 24L * 60 * 60 * 1000;
    private File pendingFile;
    private String pendingFileName;
    private ValueCallback<Uri[]> pendingFilePicker;
    private boolean copyingExport;
    private boolean retainedForRecreation;

    // Bounded bridge messages are written to a private cache file, not held in the heap.
    private File incomingPath;
    private FileOutputStream incomingFile;
    private long incomingBytes;
    private String incomingFileName;
    private String incomingFileType;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        restorePendingExport(savedInstanceState);
        pruneStaleExports();

        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor(DEFAULT_BACKGROUND));
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor(DEFAULT_BACKGROUND));
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        applySystemBarPadding(root);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setSupportMultipleWindows(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        webView.addJavascriptInterface(new AndroidBridge(), "DampyAndroid");
        webView.setWebViewClient(new AppWebViewClient());
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                // Lets the page's "upload image" buttons open the phone's file picker.
                if (pendingFilePicker != null) {
                    pendingFilePicker.onReceiveValue(null);
                }
                pendingFilePicker = callback;
                Intent intent = params.createIntent();
                if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                try {
                    startActivityForResult(intent, REQUEST_PICK_FILES);
                } catch (ActivityNotFoundException e) {
                    pendingFilePicker = null;
                    Toast.makeText(MainActivity.this, "No app available to choose files", Toast.LENGTH_LONG).show();
                    return false;
                }
                return true;
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                // Do not log manuscript text, search terms or URLs from release builds.
                if (debuggable) Log.i(TAG, message.messageLevel() + " " + message.message()
                        + " (" + message.sourceId() + ":" + message.lineNumber() + ")");
                else if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    String msg = message.message();
                    boolean scriptFailure = msg != null && (msg.startsWith("Uncaught ") ||
                            msg.startsWith("ReferenceError:") || msg.startsWith("TypeError:") ||
                            msg.startsWith("SyntaxError:"));
                    if (scriptFailure) Log.e(TAG, "DAMPY_UNCAUGHT_SCRIPT_ERROR");
                    else Log.e(TAG, "Web console error at line " + message.lineNumber());
                }
                return true;
            }
        });

        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            webView.loadUrl(START_URL);
        }
    }

    /** Keeps the page clear of the status bar and navigation bar (needed on Android 15+). */
    private void applySystemBarPadding(View root) {
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            int left;
            int top;
            int right;
            int bottom;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                left = bars.left;
                top = bars.top;
                right = bars.right;
                bottom = bars.bottom;
            } else {
                left = insets.getSystemWindowInsetLeft();
                top = insets.getSystemWindowInsetTop();
                right = insets.getSystemWindowInsetRight();
                bottom = insets.getSystemWindowInsetBottom();
            }
            view.setPadding(left, top, right, bottom);
            return insets;
        });
        root.requestApplyInsets();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        synchronized (this) {
            if (pendingFile != null) {
                outState.putString("dampy_pending_export_file", pendingFile.getName());
                outState.putString("dampy_pending_export_name", pendingFileName);
                retainedForRecreation = true;
            }
        }
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        synchronized (this) {
            discardIncoming();
            if (!retainedForRecreation || isFinishing()) deleteStaged(pendingFile);
            pendingFile = null;
        }
        if (webView != null) {
            webView.removeJavascriptInterface("DampyAndroid");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_PICK_FILES) {
            deliverPickedFiles(resultCode, data);
            return;
        }
        if (requestCode != REQUEST_SAVE_FILE) {
            return;
        }
        final File staged;
        final String name;
        final Uri destination = data == null ? null : data.getData();
        synchronized (this) {
            staged = pendingFile;
            name = pendingFileName;
            pendingFile = null;
            pendingFileName = null;
            retainedForRecreation = false;
            if (resultCode == RESULT_OK && destination != null && staged != null) copyingExport = true;
        }
        if (resultCode != RESULT_OK || destination == null || staged == null) {
            deleteStaged(staged);
            showLongToast(resultCode == RESULT_OK ? "The staged export is no longer available. Export again." : "Save cancelled");
            return;
        }
        new Thread(() -> {
            boolean complete = false;
            try (InputStream in = new FileInputStream(staged);
                 OutputStream out = getContentResolver().openOutputStream(destination, "w")) {
                if (out == null) throw new IOException("Could not open the chosen destination");
                byte[] buf = new byte[64 * 1024];
                int read;
                while ((read = in.read(buf)) != -1) out.write(buf, 0, read);
                out.flush();
                complete = true;
            } catch (IOException | SecurityException e) {
                complete = false;
                Log.e(TAG, "Could not write the selected export", e);
                showLongToast("Could not finish saving the file. Check the destination and try again.");
            } finally {
                deleteStaged(staged);
                synchronized (MainActivity.this) { copyingExport = false; }
            }
            if (complete) {
                Log.i(TAG, "DAMPY_EXPORT_SAVED");
                showLongToast("Saved " + name);
            }
        }, "DampyExportCopy").start();
    }

    private void deliverPickedFiles(int resultCode, Intent data) {
        ValueCallback<Uri[]> callback = pendingFilePicker;
        pendingFilePicker = null;
        if (callback == null) {
            return;
        }
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null && clip.getItemCount() > 0) {
                result = new Uri[clip.getItemCount()];
                for (int i = 0; i < clip.getItemCount(); i++) {
                    result[i] = clip.getItemAt(i).getUri();
                }
            } else if (data.getData() != null) {
                result = new Uri[] { data.getData() };
            }
        }
        callback.onReceiveValue(result);
    }

    private void restorePendingExport(Bundle state) {
        if (state == null) return;
        String file = state.getString("dampy_pending_export_file");
        if (file == null || !file.matches("dampy-out-[0-9]+[.]tmp")) return;
        File candidate = new File(getCacheDir(), file);
        if (candidate.isFile() && candidate.length() > 0 && candidate.length() <= MAX_EXPORT_BYTES) {
            pendingFile = candidate;
            pendingFileName = sanitizeFileName(state.getString("dampy_pending_export_name"));
        }
    }

    private void pruneStaleExports() {
        File[] files = getCacheDir().listFiles();
        if (files == null) return;
        long olderThan = System.currentTimeMillis() - STAGED_EXPORT_TTL;
        for (File f : files) {
            if (f.getName().startsWith(STAGED_EXPORT_PREFIX) && !f.equals(pendingFile)
                    && f.isFile() && f.lastModified() < olderThan) deleteStaged(f);
        }
    }

    private static void deleteStaged(File file) {
        if (file != null && file.exists() && !file.delete()) Log.w(TAG, "Could not clean a cached export");
    }

    // Caller holds MainActivity's lock.
    private void discardIncoming() {
        if (incomingFile != null) {
            try { incomingFile.close(); } catch (IOException ignored) { }
        }
        incomingFile = null;
        deleteStaged(incomingPath);
        incomingPath = null;
        incomingBytes = 0;
        incomingFileName = null;
        incomingFileType = null;
    }

    private void promptForStagedExport(File staged, String title, String mime) {
        runOnUiThread(() -> {
            synchronized (MainActivity.this) {
                if (pendingFile != staged || isFinishing() || isDestroyed()) return;
            }
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mime);
            intent.putExtra(Intent.EXTRA_TITLE, title);
            try {
                startActivityForResult(intent, REQUEST_SAVE_FILE);
            } catch (ActivityNotFoundException | SecurityException e) {
                synchronized (MainActivity.this) {
                    if (pendingFile == staged) { pendingFile = null; pendingFileName = null; }
                }
                deleteStaged(staged);
                showLongToast("Android could not open a file-saving app.");
            }
        });
    }

    private void showLongToast(String text) {
        runOnUiThread(() -> Toast.makeText(MainActivity.this, text, Toast.LENGTH_LONG).show());
    }

    private void openExternally(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No app found to open this link", Toast.LENGTH_SHORT).show();
        }
    }

    /** Methods the web page can call as window.DampyAndroid.*. */
    private final class AndroidBridge {

        @JavascriptInterface
        public void saveFile(String fileName, String mimeType, String base64Data) {
            // Compatibility path for small exports; the current web app always uses chunks.
            if (base64Data == null || base64Data.length() > 1024 * 1024) {
                showLongToast("Use the current DAMPY exporter for larger files.");
                return;
            }
            if (beginFile(fileName, mimeType) && appendFile(base64Data)) finishFile();
        }

        @JavascriptInterface
        public boolean beginFile(String fileName, String mimeType) {
            synchronized (MainActivity.this) {
                if (incomingFile != null || pendingFile != null || copyingExport || isDestroyed()) {
                    showLongToast("Finish or cancel the current export before starting another.");
                    return false;
                }
                try {
                    incomingPath = File.createTempFile(STAGED_EXPORT_PREFIX, ".tmp", getCacheDir());
                    incomingFile = new FileOutputStream(incomingPath);
                    incomingFileName = sanitizeFileName(fileName);
                    incomingFileType = (mimeType == null || mimeType.isEmpty()) ? "application/octet-stream" : mimeType;
                    incomingBytes = 0;
                    return true;
                } catch (IOException e) {
                    discardIncoming();
                    showLongToast("Not enough local storage to prepare the export.");
                    return false;
                }
            }
        }

        @JavascriptInterface
        public boolean appendFile(String base64Chunk) {
            synchronized (MainActivity.this) {
                if (incomingFile == null) return false;
                try {
                    if (base64Chunk == null || base64Chunk.length() > 1024 * 1024)
                        throw new IllegalArgumentException("Chunk too large");
                    byte[] bytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                    if (incomingBytes + bytes.length > MAX_EXPORT_BYTES)
                        throw new IllegalArgumentException("Export too large");
                    incomingFile.write(bytes);
                    incomingBytes += bytes.length;
                    return true;
                } catch (IOException | IllegalArgumentException | OutOfMemoryError e) {
                    discardIncoming();
                    showLongToast("Could not stage this export. Check storage or reduce the file size.");
                    return false;
                }
            }
        }

        @JavascriptInterface
        public void abortFile() {
            synchronized (MainActivity.this) { discardIncoming(); }
        }

        @JavascriptInterface
        public void finishFile() {
            final File staged;
            final String name;
            final String mime;
            synchronized (MainActivity.this) {
                if (incomingFile == null) return;
                if (incomingBytes == 0) { discardIncoming(); showLongToast("Empty export."); return; }
                try { incomingFile.close(); }
                catch (IOException e) { discardIncoming(); showLongToast("Could not finish staging the export."); return; }
                staged = incomingPath;
                name = incomingFileName;
                mime = incomingFileType;
                incomingFile = null;
                incomingPath = null;
                incomingBytes = 0;
                incomingFileName = null;
                incomingFileType = null;
                pendingFile = staged;
                pendingFileName = name;
                retainedForRecreation = false;
            }
            promptForStagedExport(staged, name, mime);
        }

        @JavascriptInterface
        public void copyText(String text, String label) {
            runOnUiThread(() -> {
                ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard != null) {
                    clipboard.setPrimaryClip(ClipData.newPlainText(label == null ? "DAMPY" : label, text));
                }
            });
        }
    }

    static String sanitizeFileName(String name) {
        String cleaned = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "-").trim();
        return cleaned.isEmpty() ? "dampy-file" : cleaned;
    }

    /** Serves the bundled web files and sends every other link to the browser. */
    private final class AppWebViewClient extends WebViewClient {

        private boolean isLocal(Uri uri) {
            return "https".equalsIgnoreCase(uri.getScheme())
                    && APP_HOST.equalsIgnoreCase(uri.getHost())
                    && uri.getUserInfo() == null
                    && (uri.getPort() == -1 || uri.getPort() == 443);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            if (!START_URL.equals(url)) return;
            // Android's accessibility dump may omit visible WebView text. Report only
            // a fixed readiness marker, never any manuscript or user data.
            view.evaluateJavascript(
                    "(function(){const title=document.getElementById('dampySectionTitle');"
                            + "const brand=document.querySelector('.dampy-wordmark');"
                            + "return !!(title && brand && title.getClientRects().length"
                            + " && brand.getClientRects().length"
                            + " && title.textContent.trim()==='Publishing dashboard'"
                            + " && brand.textContent.trim()==='DAMPY STUDIO');})()",
                    result -> {
                        if (!"true".equals(result) || !START_URL.equals(view.getUrl())) return;
                        view.postVisualStateCallback(1L, new WebView.VisualStateCallback() {
                            @Override public void onComplete(long requestId) {
                                if (START_URL.equals(view.getUrl())) Log.i(TAG, "DAMPY_DASHBOARD_READY");
                            }
                        });
                    });
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (isLocal(uri)) return !request.isForMainFrame();
            if (!request.isForMainFrame()) return true;
            if ("https".equalsIgnoreCase(uri.getScheme()) && uri.getUserInfo() == null) {
                openExternally(uri);
            }
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!isLocal(uri)) {
                if (request.isForMainFrame()) return notFound();
                return null; // Page CSP restricts network requests to approved catalogue hosts.
            }
            if (!"GET".equalsIgnoreCase(request.getMethod())) return notFound();
            String path = uri.getPath();
            if (path == null || path.isEmpty() || path.equals("/")) {
                path = "/index.html";
            }
            if (path.contains("..")) {
                return notFound();
            }
            try {
                InputStream stream = getAssets().open("www" + path);
                String mime = mimeTypeFor(path);
                boolean text = mime.startsWith("text/") || mime.endsWith("json") || mime.endsWith("xml");
                WebResourceResponse response = new WebResourceResponse(mime, text ? "utf-8" : null, stream);
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-cache");
                headers.put("X-Content-Type-Options", "nosniff");
                headers.put("Referrer-Policy", "no-referrer");
                headers.put("X-Frame-Options", "DENY");
                headers.put("Access-Control-Allow-Origin", "https://" + APP_HOST);
                response.setResponseHeaders(headers);
                return response;
            } catch (IOException e) {
                return notFound();
            }
        }

        private WebResourceResponse notFound() {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                    new HashMap<>(), new java.io.ByteArrayInputStream(new byte[0]));
        }
    }

    static String mimeTypeFor(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js")) return "text/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json";
        String ext = MimeTypeMap.getFileExtensionFromUrl(path);
        String type = ext == null ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return type == null ? "application/octet-stream" : type;
    }
}
