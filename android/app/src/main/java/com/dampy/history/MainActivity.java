package com.dampy.history;

import android.annotation.TargetApi;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.system.StructStat;
import android.system.OsConstants;
import android.system.Os;
import android.system.ErrnoException;
import android.os.SystemClock;
import android.os.ParcelFileDescriptor;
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
import android.webkit.RenderProcessGoneDetail;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.LinearLayout;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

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
    static final String EXTRA_OPEN_TAB = "dampy_open_tab";
    private static final String TAG = "DampyWeb";
    private static final long MAX_EXPORT_BYTES = 384L * 1024 * 1024;
    private static final int REQUEST_SAVE_FILE = 4201;
    private static final int REQUEST_PICK_FILES = 4202;
    private static final int PICKED_FILE_TRIES = 40;
    private static final long PICKED_FILE_WAIT_MS = 25;
    private static final Pattern MIME_TYPE_PATTERN =
            Pattern.compile("^[a-z0-9.+-]+/(\\*|[a-z0-9.+-]+)$");
    private static final String DEFAULT_BACKGROUND = "#012820";
    private static final int STUDIO_INK = 0xff0a171b;
    private static final int STUDIO_PANEL = 0xff14282c;
    private static final int STUDIO_GOLD = 0xfff4ca82;
    private static final int STUDIO_PAPER = 0xfffff6df;

    private WebView webView;
    private StudioLibrary library;
    private DampySecurityManager security;
    private View lockOverlay;
    private final AtomicBoolean mp4Encoding = new AtomicBoolean(false);
    private final AtomicBoolean mp4Cancel = new AtomicBoolean(false);
    private boolean showingEditor;
    private String requestedTab;
    private int screenGeneration;
    private static final String STAGED_EXPORT_PREFIX = "dampy-out-";
    private static final String PROMO_MEDIA_DIR = "dampy-mp4-media";
    private static final long MAX_PROMO_ASSET_BYTES = 8L * 1024 * 1024;
    private static final long MAX_PROMO_TOTAL_BYTES = 24L * 1024 * 1024;
    private static final long STAGED_EXPORT_TTL = 24L * 60 * 60 * 1000;
    private final Map<String, File> promoAssets = new HashMap<>();
    private final Map<String, FileOutputStream> openPromoStreams = new HashMap<>();
    private long promoTotalBytes;
    private File pendingFile;
    private String pendingFileName;
    private ValueCallback<Uri[]> pendingFilePicker;
    private boolean awaitingFilePicker;
    private boolean notifiedInterruptedPicker;
    private AlertDialog unsavedEditsDialog;
    private Object onBackInvokedCallback;
    private volatile boolean hasUnsavedEdits;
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
        security = new DampySecurityManager(this);
        if (savedInstanceState == null) {
            security.resetSessionForColdStart();
        }
        security.applyWindowFlag(this);
        WeeklyResearchScheduler.ensureScheduled(getApplicationContext());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedCallback = BackInvokedCompat.register(this);
        }
        restorePendingExport(savedInstanceState);
        pruneStaleExports();

        if (savedInstanceState != null && savedInstanceState.getBoolean("dampy_awaiting_file_picker")) {
            notifiedInterruptedPicker = true;
            Toast.makeText(this,
                    "File selection was interrupted when Android restarted the app. Please select the file again.",
                    Toast.LENGTH_LONG).show();
        }
        String intentTab = safeTabFromIntent(getIntent());
        if (intentTab != null) {
            requestedTab = intentTab;
            openEditor();
        } else if (savedInstanceState != null && savedInstanceState.getBoolean("editor")) openEditor();
        else showLibrary();
        refreshLockUi();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String intentTab = safeTabFromIntent(intent);
        if (intentTab == null) return;
        requestedTab = intentTab;
        if (showingEditor && webView != null) {
            webView.evaluateJavascript("typeof switchTab==='function'&&switchTab('" + intentTab + "')", null);
            requestedTab = null;
        } else {
            openEditor();
        }
    }

    private static String safeTabFromIntent(Intent intent) {
        if (intent == null) return null;
        String tab = intent.getStringExtra(EXTRA_OPEN_TAB);
        if ("trends".equals(tab) || "lab".equals(tab) || "revenue".equals(tab)
                || "weekly".equals(tab) || "production".equals(tab)) {
            return tab;
        }
        return null;
    }

    private void showLibrary() {
        showingEditor=false;
        int request=++screenGeneration;
        LinearLayout loading=new LinearLayout(this);
        loading.setOrientation(LinearLayout.VERTICAL);
        loading.setGravity(android.view.Gravity.CENTER);
        int emerald=getColor(R.color.dampy_brand_emerald);
        loading.setBackgroundColor(emerald);
        getWindow().setStatusBarColor(emerald);
        getWindow().setNavigationBarColor(emerald);
        // Decode a bounded display copy. The master is preserved in the resources.
        android.graphics.BitmapFactory.Options options=new android.graphics.BitmapFactory.Options();
        options.inSampleSize=4;
        android.widget.ImageView logo=new android.widget.ImageView(this);
        logo.setImageBitmap(android.graphics.BitmapFactory.decodeResource(
                getResources(),R.drawable.dampy_brand_master,options));
        logo.setContentDescription(getString(R.string.app_name));
        android.util.DisplayMetrics screen=getResources().getDisplayMetrics();
        int side=Math.min(Math.round(184*screen.density),Math.min(screen.widthPixels,screen.heightPixels)/2);
        loading.addView(logo,side,side);
        ProgressBar spinner=new ProgressBar(this);
        spinner.setIndeterminateTintList(ColorStateList.valueOf(STUDIO_GOLD));
        loading.addView(spinner);
        setContentView(loading);
        applySystemBarPadding(loading);
        new Thread(() -> {
            try {
                ReviewBook book=ReviewBook.load(this);
                runOnUiThread(() -> {
                    if(request==screenGeneration && !isFinishing() && !isDestroyed()) {
                        library=new StudioLibrary(this,book);
                        if(book.setAsideInvalidSave)
                            showLongToast("Your last saved edition could not be opened, so the sample is shown. Save the review ZIP again from Studio.");
                    }
                });
            } catch(Exception failure){
                runOnUiThread(() -> {
                    if(request!=screenGeneration || isDestroyed())return;
                    loading.removeAllViews();
                    Button retry=new Button(this);
                    retry.setText("Library unavailable · Open editor");
                    retry.setTextColor(STUDIO_PAPER);
                    retry.setBackgroundColor(STUDIO_PANEL);
                    int minHeight=Math.round(48*getResources().getDisplayMetrics().density);
                    int pad=Math.round(16*getResources().getDisplayMetrics().density);
                    retry.setMinimumHeight(minHeight);
                    retry.setPadding(pad,pad/2,pad,pad/2);
                    retry.setOnClickListener(v->openEditor());
                    loading.addView(retry);
                });
            }
        },"DampyReadIndex").start();
    }

    void openEditor() {
        if (showingEditor) return;
        showingEditor=true;
        hasUnsavedEdits=false;
        awaitingFilePicker=false;
        screenGeneration++;
        if(library!=null){library.release();library=null;}
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        try {
            WebView.setWebContentsDebuggingEnabled(debuggable);
            webView=new WebView(this);
        } catch(RuntimeException unavailable) {
            showLongToast("Update Android System WebView to use the editor.");
            showLibrary();
            return;
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor(DEFAULT_BACKGROUND));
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
                    ValueCallback<Uri[]> previous = pendingFilePicker;
                    pendingFilePicker = null;
                    previous.onReceiveValue(null);
                }
                pendingFilePicker = callback;
                awaitingFilePicker = true;
                notifiedInterruptedPicker = false;
                Intent intent = params != null ? params.createIntent() : null;
                if (intent == null) {
                    intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                }
                List<String> mimeTypes = normalizeAcceptMimeTypes(params == null ? null : params.getAcceptTypes());
                if (mimeTypes.size() > 1) {
                    intent.setType(commonMimeTypePrefix(mimeTypes));
                    intent.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toArray(new String[0]));
                } else if (mimeTypes.size() == 1) {
                    String currentType = intent.getType();
                    if (currentType == null || currentType.isEmpty() || "*/*".equals(currentType)) {
                        intent.setType(mimeTypes.get(0));
                    }
                }
                if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                try {
                    startActivityForResult(intent, REQUEST_PICK_FILES);
                } catch (ActivityNotFoundException | SecurityException e) {
                    pendingFilePicker = null;
                    awaitingFilePicker = false;
                    // Per WebChromeClient.onShowFileChooser contract, cancel by invoking
                    // onReceiveValue(null) and returning true so future picker taps keep working.
                    callback.onReceiveValue(null);
                    Toast.makeText(MainActivity.this, "No app available to choose files", Toast.LENGTH_LONG).show();
                    return true;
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

        // Start at a known local document. A saved WebView back stack may contain a dead renderer.
        webView.loadUrl(START_URL);
    }

    private static List<String> normalizeAcceptMimeTypes(String[] acceptTypes) {
        Set<String> resolved = new LinkedHashSet<>();
        if (acceptTypes == null) return new ArrayList<>();
        MimeTypeMap map = MimeTypeMap.getSingleton();
        for (String raw : acceptTypes) {
            if (raw == null) continue;
            for (String token : raw.split(",")) {
                String value = token.trim().toLowerCase(Locale.ROOT);
                int paramStart = value.indexOf(';');
                if (paramStart >= 0) value = value.substring(0, paramStart).trim();
                if (value.isEmpty()) continue;
                if (MIME_TYPE_PATTERN.matcher(value).matches()) {
                    resolved.add(value);
                } else if (value.startsWith(".") && value.length() > 1) {
                    String mapped = map.getMimeTypeFromExtension(value.substring(1));
                    if (mapped != null && !mapped.isEmpty()) {
                        String normalized = mapped.toLowerCase(Locale.ROOT);
                        if (MIME_TYPE_PATTERN.matcher(normalized).matches()) resolved.add(normalized);
                    }
                }
            }
        }
        return new ArrayList<>(resolved);
    }

    private static String commonMimeTypePrefix(List<String> mimeTypes) {
        String prefix = null;
        for (String mime : mimeTypes) {
            int slash = mime.indexOf('/');
            if (slash <= 0) return "*/*";
            String current = mime.substring(0, slash);
            if (prefix == null) prefix = current;
            else if (!prefix.equals(current)) return "*/*";
        }
        return prefix == null ? "*/*" : prefix + "/*";
    }

    /** Keeps the page clear of the status bar and navigation bar (needed on Android 15+). */
    void applySystemBarPadding(View root) {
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
        outState.putBoolean("dampy_awaiting_file_picker", awaitingFilePicker);
        outState.putBoolean("editor", showingEditor);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (security != null) {
            boolean externalBusy;
            synchronized (this) {
                externalBusy = awaitingFilePicker || pendingFile != null || copyingExport;
            }
            security.onForeground(System.currentTimeMillis(), externalBusy);
            refreshLockUi();
        }
    }

    @Override
    protected void onPause() {
        // Ask the editor to store unsaved inputs before Android can stop or kill the app
        // (for example while a file picker is open on a low-memory phone).
        if (webView != null) webView.evaluateJavascript(
                "window.dampyFlushDraft&&window.dampyFlushDraft()", null);
        if (security != null) {
            security.markPaused(System.currentTimeMillis());
        }
        super.onPause();
    }

    void refreshLockUi() {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed() || security == null) return;
            security.applyWindowFlag(this);
            ViewGroup content = findViewById(android.R.id.content);
            if (content == null) return;
            if (security.isLocked()) {
                if (lockOverlay == null) {
                    lockOverlay = security.buildLockOverlay(this, this::refreshLockUi);
                }
                if (lockOverlay.getParent() == null) {
                    content.addView(lockOverlay, new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                }
                lockOverlay.bringToFront();
            } else if (lockOverlay != null && lockOverlay.getParent() instanceof ViewGroup) {
                ((ViewGroup) lockOverlay.getParent()).removeView(lockOverlay);
                lockOverlay = null;
            }
            if (webView != null) {
                webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('dampy-security-changed'));", null);
            }
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (handleBackNavigation()) return;
        super.onBackPressed();
    }

    private boolean handleBackNavigation() {
        if (security != null && security.isLocked()) return false;
        if (library!=null && library.back()) return true;
        if (webView!=null) {
            if(webView.canGoBack()){webView.goBack();return true;}
            if (hasUnsavedEdits) {
                if (unsavedEditsDialog != null && unsavedEditsDialog.isShowing()) return true;
                final WebView current = webView;
                unsavedEditsDialog = new AlertDialog.Builder(this)
                        .setTitle("Discard unsaved edits?")
                        .setMessage("You have unsaved changes in the editor. Leave without saving?")
                        .setNegativeButton("Stay", null)
                        .setPositiveButton("Discard & leave", (dialog, which) -> {
                            if (webView == current) {
                                closeEditor(current, false);
                                showLibrary();
                            }
                        })
                        .setOnDismissListener(dialog -> {
                            if (unsavedEditsDialog == dialog) unsavedEditsDialog = null;
                        })
                        .show();
                return true;
            }
            closeEditor(webView,false);
            showLibrary();
            return true;
        }
        return false;
    }

    private static final class BackInvokedCompat {
        @TargetApi(Build.VERSION_CODES.TIRAMISU)
        static Object register(MainActivity activity) {
            android.window.OnBackInvokedCallback callback = () -> {
                if (!activity.handleBackNavigation() && !activity.isFinishing() && !activity.isDestroyed()) {
                    activity.finishAfterTransition();
                }
            };
            activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback);
            return callback;
        }

        @TargetApi(Build.VERSION_CODES.TIRAMISU)
        static void unregister(MainActivity activity, Object callback) {
            activity.getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(
                    (android.window.OnBackInvokedCallback) callback);
        }
    }

    private void closeEditor(WebView view,boolean gone) {
        dismissUnsavedEditsDialog();
        webView=null;
        hasUnsavedEdits=false;
        awaitingFilePicker=false;
        if(pendingFilePicker!=null && !gone){
            ValueCallback<Uri[]> pending=pendingFilePicker;
            pendingFilePicker=null;
            pending.onReceiveValue(null);
        }
        pendingFilePicker=null;
        synchronized(this){discardIncoming();}
        if(view.getParent() instanceof ViewGroup)((ViewGroup)view.getParent()).removeView(view);
        if(!gone)view.removeJavascriptInterface("DampyAndroid");
        view.destroy();
    }

    private void dismissUnsavedEditsDialog() {
        if (unsavedEditsDialog != null) {
            AlertDialog dialog = unsavedEditsDialog;
            unsavedEditsDialog = null;
            dialog.dismiss();
        }
    }

    @Override
    protected void onDestroy() {
        mp4Cancel.set(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && onBackInvokedCallback != null) {
            BackInvokedCompat.unregister(this, onBackInvokedCallback);
            onBackInvokedCallback = null;
        }
        dismissUnsavedEditsDialog();
        synchronized (this) {
            discardIncoming();
            clearPromoAssetsInternal();
            if (!retainedForRecreation || isFinishing()) deleteStaged(pendingFile);
            pendingFile = null;
        }
        screenGeneration++;
        if(library!=null)library.release();
        if(webView!=null)closeEditor(webView,false);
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
                if(complete && name != null && name.endsWith("-kdp-review.zip") && !ReviewBook.remember(this,staged))
                    showLongToast("The file was saved. The offline library could not be refreshed.");
                deleteStaged(staged);
                synchronized (MainActivity.this) { copyingExport = false; }
            }
            if (complete) {
                Log.i(TAG, "DAMPY_EXPORT_SAVED");
                showLongToast("Saved " + name);
            }
        }, "DampyExportCopy").start();
    }

    void saveEdition(ReviewBook book,String entry,String filename,String mime) {
        AndroidBridge bridge=new AndroidBridge();
        if(!bridge.beginFile(filename,mime))return;
        new Thread(() -> {
            try(ZipFile zip=new ZipFile(book.archive)) {
                InputStream opened;
                if(entry==null){
                    opened=new FileInputStream(book.archive);
                } else {
                    ZipEntry zipEntry=zip.getEntry(entry);
                    if(zipEntry==null) throw new IOException("Missing archive entry: "+entry);
                    opened=zip.getInputStream(zipEntry);
                    if(opened==null) throw new IOException("Unreadable archive entry: "+entry);
                }
                try(InputStream input=opened){
                    byte[] buffer=new byte[64*1024];
                    int count;
                    while((count=input.read(buffer))!=-1) {
                        synchronized(MainActivity.this) {
                            if(incomingFile==null)return;
                            if(incomingBytes+count>MAX_EXPORT_BYTES)throw new IOException("Export too large");
                            incomingFile.write(buffer,0,count);
                            incomingBytes+=count;
                        }
                    }
                }
                bridge.finishFile();
            } catch(IOException e) {
                bridge.abortFile();
                showLongToast("Could not prepare this edition. Check available storage.");
            }
        },"DampyReadEdition").start();
    }

    private void deliverPickedFiles(int resultCode, Intent data) {
        awaitingFilePicker = false;
        ValueCallback<Uri[]> callback = pendingFilePicker;
        pendingFilePicker = null;
        if (callback == null) {
            if (resultCode == RESULT_OK && !notifiedInterruptedPicker) {
                notifiedInterruptedPicker = true;
                Toast.makeText(this,
                        "File selection could not be delivered after the app restarted. Please select the file again.",
                        Toast.LENGTH_LONG).show();
            }
            return;
        }
        notifiedInterruptedPicker = false;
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
        if (result == null || result.length == 0) {
            callback.onReceiveValue(result);
            return;
        }
        // This callback belongs to this choice, so a later picker can't get these files.
        final Uri[] picked = result;
        new Thread(() -> {
            for (Uri uri : picked) waitUntilSettled(uri);
            runOnUiThread(() -> callback.onReceiveValue(picked));
        }, "DampyPickedFiles").start();
    }

    /**
     * Android's photo picker makes the file behind a picked address when it is first opened. For a moment its
     * size and change time still move. WebView notes both when it gets the address and refuses to read a file
     * that no longer matches, so the page could not read the picture. The address is handed over once two
     * openings in a row show the same file. If that never happens the page still gets it, and says so if the
     * file can't be read.
     */
    private void waitUntilSettled(Uri uri) {
        long lastSize = -1, lastTime = -1;
        for (int i = 0; i < PICKED_FILE_TRIES; i++) {
            final long size, time;
            try (ParcelFileDescriptor file = getContentResolver().openFileDescriptor(uri, "r")) {
                if (file == null) return;
                StructStat stat = Os.fstat(file.getFileDescriptor());
                if (!OsConstants.S_ISREG(stat.st_mode)) return; // A stream has no lasting size or time.
                size = stat.st_size;
                time = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1
                        ? stat.st_mtim.tv_sec * 1000 + stat.st_mtim.tv_nsec / 1_000_000 : stat.st_mtime * 1000;
            } catch (IOException | ErrnoException | RuntimeException e) {
                return; // The page reports a file that can't be opened.
            }
            if (size > 0 && size == lastSize && time == lastTime) return;
            lastSize = size;
            lastTime = time;
            SystemClock.sleep(PICKED_FILE_WAIT_MS);
        }
        Log.w(TAG, "DAMPY_PICKED_FILE_UNSETTLED");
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
        File mediaDir = new File(getCacheDir(), PROMO_MEDIA_DIR);
        if (mediaDir.isDirectory()) {
            File[] mFiles = mediaDir.listFiles();
            if (mFiles != null) {
                for (File mf : mFiles) {
                    if (mf.isFile() && mf.lastModified() < olderThan) deleteStaged(mf);
                }
            }
        }
    }

    // Caller holds MainActivity's lock.
    private void clearPromoAssetsInternal() {
        for (FileOutputStream fos : openPromoStreams.values()) {
            try { fos.close(); } catch (IOException ignored) { }
        }
        openPromoStreams.clear();
        for (File f : promoAssets.values()) {
            deleteStaged(f);
        }
        promoAssets.clear();
        promoTotalBytes = 0L;
        File mediaDir = new File(getCacheDir(), PROMO_MEDIA_DIR);
        if (mediaDir.isDirectory()) {
            File[] mFiles = mediaDir.listFiles();
            if (mFiles != null) {
                for (File mf : mFiles) deleteStaged(mf);
            }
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

        @JavascriptInterface
        public void setUnsavedEdits(boolean dirty) {
            hasUnsavedEdits = dirty;
        }

        @JavascriptInterface
        public String getSecurityStatus() {
            return security == null ? "{\"available\":false,\"native\":true}" : security.getStatusJson();
        }

        @JavascriptInterface
        public void openSecuritySetup() {
            runOnUiThread(() -> {
                if (security != null && !isFinishing() && !isDestroyed()) {
                    security.showSecurityDialog(MainActivity.this, MainActivity.this::refreshLockUi);
                }
            });
        }

        @JavascriptInterface
        public void lockNow() {
            runOnUiThread(() -> {
                if (security != null && security.isPinConfigured()) {
                    security.lockNow();
                    refreshLockUi();
                } else {
                    showLongToast("Set a native PIN first to lock DAMPY Studio.");
                }
            });
        }

        @JavascriptInterface
        public void setSecureScreen(boolean enabled) {
            runOnUiThread(() -> {
                if (security != null) {
                    security.setSecureScreenEnabled(enabled);
                    security.applyWindowFlag(MainActivity.this);
                }
            });
        }

        @JavascriptInterface
        public boolean hasOfflineSpeechPack() {
            // Honest gate: no bundled offline-only speech model is installed/verified.
            return false;
        }

        @JavascriptInterface
        public boolean hasNativeMp4Encoder() {
            return DampyMp4Encoder.isAvcEncoderAvailable();
        }

        @JavascriptInterface
        public String getPromoCapabilitiesJson() {
            org.json.JSONObject obj = new org.json.JSONObject();
            try {
                obj.put("avc", DampyMp4Encoder.isAvcEncoderAvailable());
                obj.put("aac", DampyNarrationEngine.isAacEncoderAvailable());
                String voice = DampyNarrationEngine.probeOfflineVoice(MainActivity.this, "en");
                String voiceBn = DampyNarrationEngine.probeOfflineVoice(MainActivity.this, "bn");
                obj.put("offlineTtsAvailable", voice != null);
                obj.put("offlineTtsVoice", voice == null ? org.json.JSONObject.NULL : voice);
                obj.put("offlineTtsAvailableBn", voiceBn != null);
                obj.put("offlineTtsVoiceBn", voiceBn == null ? org.json.JSONObject.NULL : voiceBn);
                obj.put("ambientIsSpokenNarration", false);
                obj.put("maxResolution", "1080x1920");
                obj.put("supportsAudioTrack", DampyNarrationEngine.isAacEncoderAvailable());
                obj.put("lowRamFallback", true);
            } catch (Exception ignored) { }
            return obj.toString();
        }

        @JavascriptInterface
        public void clearPromoAssets() {
            synchronized (MainActivity.this) {
                clearPromoAssetsInternal();
            }
        }

        @JavascriptInterface
        public boolean beginPromoAsset(String assetId, String mimeType) {
            String safeId = DampyMp4Encoder.sanitizeAssetId(assetId);
            if (safeId.isEmpty() || isDestroyed()) return false;
            String mime = mimeType == null ? "" : mimeType.toLowerCase(Locale.ROOT);
            boolean allowedMime = mime.startsWith("image/") || mime.startsWith("audio/");
            if (!allowedMime) return false;
            synchronized (MainActivity.this) {
                try {
                    File mediaDir = new File(getCacheDir(), PROMO_MEDIA_DIR);
                    if (!mediaDir.exists() && !mediaDir.mkdirs()) return false;
                    FileOutputStream oldStream = openPromoStreams.remove(safeId);
                    if (oldStream != null) {
                        try { oldStream.close(); } catch (IOException ignored) { }
                    }
                    File oldFile = promoAssets.remove(safeId);
                    if (oldFile != null) {
                        promoTotalBytes = Math.max(0L, promoTotalBytes - oldFile.length());
                        deleteStaged(oldFile);
                    }
                    String ext = mime.startsWith("audio/") ? ".aud" : ".img";
                    File target = new File(mediaDir, safeId + ext);
                    openPromoStreams.put(safeId, new FileOutputStream(target));
                    promoAssets.put(safeId, target);
                    return true;
                } catch (IOException e) {
                    return false;
                }
            }
        }

        @JavascriptInterface
        public boolean appendPromoAsset(String assetId, String base64Chunk) {
            String safeId = DampyMp4Encoder.sanitizeAssetId(assetId);
            if (safeId.isEmpty() || base64Chunk == null || base64Chunk.length() > 1024 * 1024) return false;
            synchronized (MainActivity.this) {
                FileOutputStream out = openPromoStreams.get(safeId);
                File f = promoAssets.get(safeId);
                if (out == null || f == null) return false;
                try {
                    byte[] bytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                    if (f.length() + bytes.length > MAX_PROMO_ASSET_BYTES
                            || promoTotalBytes + bytes.length > MAX_PROMO_TOTAL_BYTES) {
                        return false;
                    }
                    out.write(bytes);
                    promoTotalBytes += bytes.length;
                    return true;
                } catch (IOException | IllegalArgumentException e) {
                    return false;
                }
            }
        }

        @JavascriptInterface
        public boolean finishPromoAsset(String assetId) {
            String safeId = DampyMp4Encoder.sanitizeAssetId(assetId);
            if (safeId.isEmpty()) return false;
            synchronized (MainActivity.this) {
                FileOutputStream out = openPromoStreams.remove(safeId);
                File f = promoAssets.get(safeId);
                if (out == null || f == null) return false;
                try {
                    out.flush();
                    out.close();
                    return f.isFile() && f.length() > 0;
                } catch (IOException e) {
                    deleteStaged(f);
                    promoAssets.remove(safeId);
                    return false;
                }
            }
        }

        @JavascriptInterface
        public void cancelPromoMp4() {
            mp4Cancel.set(true);
        }

        @JavascriptInterface
        public boolean exportPromoMp4(String payloadJson) {
            if (!DampyMp4Encoder.isAvcEncoderAvailable()) {
                dispatchWebEvent("dampy-mp4-complete", "{\"ok\":false,\"error\":\"No hardware or software H.264 encoder available.\"}");
                return false;
            }
            if (!mp4Encoding.compareAndSet(false, true)) {
                showLongToast("An MP4 render is already running.");
                return false;
            }
            final Map<String, File> stagedMediaSnapshot;
            synchronized (MainActivity.this) {
                if (incomingFile != null || pendingFile != null || copyingExport || isDestroyed()) {
                    mp4Encoding.set(false);
                    showLongToast("Finish or cancel the current export before rendering an MP4.");
                    return false;
                }
                for (FileOutputStream open : openPromoStreams.values()) {
                    try { open.close(); } catch (IOException ignored) { }
                }
                openPromoStreams.clear();
                stagedMediaSnapshot = new HashMap<>(promoAssets);
            }
            mp4Cancel.set(false);
            new Thread(() -> {
                File staged = null;
                boolean handedOff = false;
                try {
                    DampyMp4Encoder.Spec spec = DampyMp4Encoder.Spec.fromJson(payloadJson);
                    String fileName = sanitizeFileName(
                            spec.title.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("^-|-$", "")
                                    + "-" + spec.width + "x" + spec.height + "-" + spec.durationSec + "s-short.mp4");
                    if (fileName.startsWith("-")) fileName = "dampy" + fileName;
                    staged = File.createTempFile(STAGED_EXPORT_PREFIX, ".tmp", getCacheDir());
                    DampyMp4Encoder.EncodeResult res = DampyMp4Encoder.encode(
                            MainActivity.this, spec, stagedMediaSnapshot, staged, mp4Cancel,
                            (pct, frame, total, phase) -> {
                                String detail = "{\"pct\":" + pct + ",\"frame\":" + frame
                                        + ",\"totalFrames\":" + total + ",\"phase\":"
                                        + org.json.JSONObject.quote(phase) + "}";
                                dispatchWebEvent("dampy-mp4-progress", detail);
                            });
                    synchronized (MainActivity.this) {
                        if (incomingFile != null || pendingFile != null || copyingExport || isDestroyed()) {
                            throw new IOException("Another export started while encoding.");
                        }
                        pendingFile = staged;
                        pendingFileName = fileName;
                        retainedForRecreation = false;
                        handedOff = true;
                    }
                    org.json.JSONObject out = res.toJson();
                    out.put("fileName", fileName);
                    dispatchWebEvent("dampy-mp4-complete", out.toString());
                    promptForStagedExport(staged, fileName, "video/mp4");
                } catch (Exception e) {
                    Log.e(TAG, "MP4 encode failed", e);
                    org.json.JSONObject err = new org.json.JSONObject();
                    try {
                        err.put("ok", false);
                        err.put("cancelled", mp4Cancel.get());
                        err.put("error", e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
                    } catch (Exception ignored) { }
                    dispatchWebEvent("dampy-mp4-complete", err.toString());
                    showLongToast(mp4Cancel.get() ? "MP4 render cancelled." : "Could not encode H.264 MP4.");
                } finally {
                    synchronized (MainActivity.this) {
                        clearPromoAssetsInternal();
                    }
                    if (!handedOff && staged != null) deleteStaged(staged);
                    mp4Encoding.set(false);
                }
            }, "DampyMp4Encode").start();
            return true;
        }
    }

    private void dispatchWebEvent(String name, String jsonDetail) {
        runOnUiThread(() -> {
            if (webView != null && !isDestroyed()) {
                webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent("
                                + org.json.JSONObject.quote(name)
                                + ",{detail:" + jsonDetail + "}));",
                        null);
            }
        });
    }

    static String sanitizeFileName(String name) {
        String cleaned = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "-").trim();
        return cleaned.isEmpty() ? "dampy-file" : cleaned;
    }

    /** Serves the bundled web files and sends every other link to the browser. */
    private final class AppWebViewClient extends WebViewClient {

        private boolean isLocal(Uri uri) {
            return isLocalAppUri(uri);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            if (webView!=view || !START_URL.equals(url)) return;
            final String targetTab = requestedTab != null ? requestedTab : "production";
            requestedTab = null;
            // The actual editor must be visible, not just a page title or a library fallback.
            view.evaluateJavascript(
                    "(function(){if(typeof switchTab!=='function')return false; switchTab('" + targetTab + "');"
                    + "const readyField=document.getElementById('pubManuscript');"
                    + "const visibleOk='" + targetTab + "'==='production' ? !!(readyField && readyField.getClientRects().length) : true;"
                    + "return !!(readyField && visibleOk && window.DampyAndroid"
                    + " && window.DampyProductionPDF && typeof pubExportReviewBundle==='function');})()",
                    result -> {
                        if (!"true".equals(result) || webView!=view) return;
                        view.postVisualStateCallback(1L, new WebView.VisualStateCallback() {
                            @Override public void onComplete(long requestId) {
                                if (webView==view && START_URL.equals(view.getUrl())) Log.i(TAG,"DAMPY_EDITOR_READY");
                            }
                        });
                    });
        }

        @Override
        @TargetApi(Build.VERSION_CODES.O)
        public boolean onRenderProcessGone(WebView view,RenderProcessGoneDetail detail) {
            if(view==webView){
                // Record provider details only. Never log manuscript text or URLs.
                android.content.pm.PackageInfo provider=Build.VERSION.SDK_INT>=Build.VERSION_CODES.O
                        ? WebView.getCurrentWebViewPackage() : null;
                boolean crashed=Build.VERSION.SDK_INT>=Build.VERSION_CODES.O && detail.didCrash();
                Log.e(TAG,"DAMPY_RENDERER_GONE crashed="+crashed
                        +" sdk="+Build.VERSION.SDK_INT+" provider="
                        +(provider==null ? "unknown" : provider.packageName+" "+provider.versionName));
                closeEditor(view,true);
                if(!isFinishing() && !isDestroyed()){
                    showLibrary();
                    showLongToast("Editor closed. Update Android System WebView and reopen Studio.");
                }
            }
            return true;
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
            return interceptLocalAsset(MainActivity.this, request);
        }
    }

    static boolean isLocalAppUri(Uri uri) {
        return "https".equalsIgnoreCase(uri.getScheme())
                && APP_HOST.equalsIgnoreCase(uri.getHost())
                && uri.getUserInfo() == null
                && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    static WebResourceResponse interceptLocalAsset(Context context, WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!isLocalAppUri(uri)) {
            if (request.isForMainFrame()) return localNotFound();
            return null; // Page CSP restricts network requests to approved catalogue hosts.
        }
        if (!"GET".equalsIgnoreCase(request.getMethod())) return localNotFound();
        String path = uri.getPath();
        if (path == null || path.isEmpty() || path.equals("/")) {
            path = "/index.html";
        }
        if (path.contains("..")) {
            return localNotFound();
        }
        try {
            InputStream stream = context.getAssets().open("www" + path);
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
            return localNotFound();
        }
    }

    private static WebResourceResponse localNotFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                new HashMap<>(), new java.io.ByteArrayInputStream(new byte[0]));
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
