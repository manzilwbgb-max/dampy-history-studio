package com.dampy.history;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.StaleObjectException;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Self-contained fixture runner compiled against origin/main (no androidx.work / kotlin-stdlib
 * in the app APK) so the test APK carries kotlin-stdlib itself when instrumenting older APKs
 * (main v4 for upgrade-seed and DAMPY 1.1.0 for legacy-export).
 */
@RunWith(AndroidJUnit4.class)
public class LegacyFixtureTest {
    private static final long SAVE_TIMEOUT = 240_000;
    private static final Pattern DOCUMENTS = Pattern.compile(".*\\.documentsui");
    private static final Pattern SAVE = Pattern.compile("^save$", Pattern.CASE_INSENSITIVE);
    private static final String V110_MANUSCRIPT = "Chapter 1: The Lantern Ferry\n\nThe ferry left at dawn & the river was \"quiet\" <for once>.\nA second line in the same paragraph.\n\n\u09A8\u09A6\u09C0\u09B0 \u09A7\u09BE\u09B0\u09C7\n\nChapter 2: Salt Roads\n\nTraders crossed the marsh at low tide.";
    private static final String V110_APLUS = "Module 1: The ferry route.";
    private static final String V110_ZIP = "dampy-v110-qa.zip";
    private static final String V110_SPEC = "dampy-v110-qa-spec.json";

    @Test
    public void runLegacyPhase() throws Exception {
        UiDevice dev = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
        String phase = InstrumentationRegistry.getArguments().getString("dampyPhase");
        try (ActivityScenario<MainActivity> screen = ActivityScenario.launch(MainActivity.class)) {
            if ("upgrade-seed".equals(phase)) {
                seedOlderVersionDraft(screen);
                return;
            }
            if ("legacy-export".equals(phase)) {
                exportFromVersion110(screen, dev);
                return;
            }
            throw new IllegalArgumentException("Unsupported legacy phase: " + phase);
        }
    }

    private static void seedOlderVersionDraft(ActivityScenario<MainActivity> screen) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 60_000;
        while (!"true".equals(eval(screen, "typeof pubSaveLocal==='function' && !!document.getElementById('pubManuscript')"))) {
            assertTrue("The older version's editor did not load", SystemClock.elapsedRealtime() < deadline);
            SystemClock.sleep(500);
        }
        assertEquals("true", eval(screen, "(() => {"
                + "const c=document.createElement('canvas');c.width=64;c.height=96;const x=c.getContext('2d');"
                + "x.fillStyle='#21435a';x.fillRect(0,0,64,96);x.fillStyle='#e9c46a';x.fillRect(8,8,20,30);"
                + "const cover=c.toDataURL('image/png');x.fillStyle='#9b2226';x.fillRect(30,40,20,20);"
                + "const art=c.toDataURL('image/png');"
                + "const set=(id,v)=>{document.getElementById(id).value=v;};"
                + "set('pubManuscript','Chapter 1: Written in version 4\\n\\nThis draft was saved before the update.');"
                + "set('pubReferences','1 | Upgrade fixture reference | https://example.org/upgrade');"
                + "set('pubStoryDescription','Upgrade fixture description.');"
                + "set('pubAplusCopy','Upgrade fixture A+ copy.');"
                + "set('pubPlateTarget','24');set('pubHcWidth','13.500');set('pubHcHeight','10.250');"
                + "pubCoverDataUrl=cover;pubAplusAssets=[{name:'upgrade-art.png',data:art,layout:'three',module:'2',alt:'Upgrade fixture art'}];"
                + "pubSaveLocal();"
                + "localStorage.setItem('dampyUpgradeExpect',JSON.stringify({cover,art}));"
                + "return JSON.parse(localStorage.getItem('dampy_pub_inputs')).manuscript.includes('version 4');})()"));
        File webview = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getDataDir(), "app_webview");
        long written = SystemClock.elapsedRealtime() + 20_000;
        while (!(onDisk(webview, "saved before the update") && onDisk(webview, "dampyUpgradeExpect"))) {
            assertTrue("The older version's saved draft did not reach the disk within 20 s",
                    SystemClock.elapsedRealtime() < written);
            SystemClock.sleep(250);
        }
    }

    private static void exportFromVersion110(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 60_000;
        while (!"true".equals(eval(screen, "typeof pubGeneratePackage==='function' && typeof state==='object' && !!document.getElementById('pubManuscript')"))) {
            assertTrue("DAMPY 1.1.0's page did not load", SystemClock.elapsedRealtime() < deadline);
            SystemClock.sleep(500);
        }
        assertEquals("true", eval(screen, "(() => {"
                + "const c=document.createElement('canvas');c.width=40;c.height=40;const x=c.getContext('2d');"
                + "x.fillStyle='#1d3557';x.fillRect(0,0,40,40);const a=c.toDataURL('image/png');"
                + "x.fillStyle='#e63946';x.fillRect(10,10,20,20);const b=c.toDataURL('image/jpeg',0.9);"
                + "const set=(id,v)=>{document.getElementById(id).value=v;};"
                + "set('pubManuscript'," + org.json.JSONObject.quote(V110_MANUSCRIPT) + ");set('pubAplusCopy'," + org.json.JSONObject.quote(V110_APLUS) + ");"
                + "set('pubPageCount','180');set('pubPlateTarget','48');set('pubHcWidth','13.250');set('pubHcHeight','10.125');"
                + "pubAplusAssets=[{name:'ferry route.png',data:a},{name:'salt-map.jpg',data:b}];"
                + "state.pkg.title='The Lantern Ferry (QA)';state.pkg.chapters=[['The Lantern Ferry','Dawn crossing'],['Salt Roads','Marsh trade']];"
                + "saveState();pubSaveLocal();"
                + "localStorage.setItem('dampyV110Expect',JSON.stringify({a,b}));"
                + "document.getElementById('pubGenerateZip').click();return true;})()"));
        saveInDownloads(dev, "DAMPY 1.1.0 Complete KDP ZIP", V110_ZIP);
        eval(screen, "document.getElementById('downloadJsonBtn').click(); true");
        saveInDownloads(dev, "DAMPY 1.1.0 .JSON Spec", V110_SPEC);
        long written = SystemClock.elapsedRealtime() + 30_000;
        while (!(downloadSize(V110_ZIP) > 1000 && downloadSize(V110_SPEC) > 100)) {
            assertTrue("DAMPY 1.1.0's exports did not appear in Downloads", SystemClock.elapsedRealtime() < written);
            SystemClock.sleep(500);
        }
        Log.i("DampyQA", "DAMPY_QA v110-export zip=" + downloadSize(V110_ZIP) + " spec=" + downloadSize(V110_SPEC));
    }

    private static boolean onDisk(File dir, String text) throws Exception {
        File[] files = dir.listFiles();
        if (files == null) return false;
        byte[] latin = text.getBytes(StandardCharsets.ISO_8859_1);
        byte[] wide = text.getBytes(StandardCharsets.UTF_16LE);
        for (File f : files) {
            if (f.isDirectory()) {
                if (onDisk(f, text)) return true;
                continue;
            }
            if (f.length() > 64L * 1024 * 1024) continue;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = new FileInputStream(f)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            } catch (java.io.IOException ignored) {
                continue;
            }
            byte[] data = out.toByteArray();
            if (contains(data, latin) || contains(data, wide)) return true;
        }
        return false;
    }

    private static boolean contains(byte[] haystack, byte[] needle) {
        if (needle.length == 0 || needle.length > haystack.length) return false;
        outer:
        for (int i = 0; i <= haystack.length - needle.length; i++) {
            for (int j = 0; j < needle.length; j++) {
                if (haystack[i + j] != needle[j]) continue outer;
            }
            return true;
        }
        return false;
    }

    private static long downloadSize(String name) throws Exception {
        ParcelFileDescriptor fd = InstrumentationRegistry.getInstrumentation().getUiAutomation()
                .executeShellCommand("stat -c %s /sdcard/Download/" + name);
        try (BufferedReader in = new BufferedReader(new InputStreamReader(new ParcelFileDescriptor.AutoCloseInputStream(fd)))) {
            String line = in.readLine();
            try { return line == null ? -1 : Long.parseLong(line.trim()); } catch (NumberFormatException e) { return -1; }
        }
    }

    private static void saveInDownloads(UiDevice dev, String label, String filename) {
        assertTrue(label + " did not open Android's document picker",
                dev.wait(Until.hasObject(By.pkg(DOCUMENTS)), SAVE_TIMEOUT));
        BySelector roots = By.desc(Pattern.compile("show roots|open navigation drawer", Pattern.CASE_INSENSITIVE));
        if (dev.hasObject(roots)) {
            assertTrue("Could not open the Android storage locations", tapFresh(dev, 5_000, roots));
            assertTrue("Could not select Downloads", tapFresh(dev, 12_000, By.text("Downloads")));
        }
        if (filename != null) {
            UiObject2 field = dev.wait(Until.findObject(By.clazz("android.widget.EditText")), 10_000);
            assertNotNull("The Android document picker filename field is unavailable", field);
            field.setText(filename);
        }
        assertTrue("The native Save button is unavailable for " + label,
                tapFresh(dev, 12_000, By.res(Pattern.compile(".*:id/(action_menu_save|action_save)")), By.text(SAVE), By.desc(SAVE)));
        assertTrue("The Android document picker did not close after saving " + label,
                dev.wait(Until.gone(By.pkg(DOCUMENTS)), 20_000));
        dev.waitForIdle();
    }

    private static boolean tapFresh(UiDevice dev, long timeout, BySelector... candidates) {
        long stop = SystemClock.elapsedRealtime() + timeout;
        do {
            for (BySelector selector : candidates) {
                try {
                    UiObject2 button = dev.findObject(selector);
                    if (button != null && button.isEnabled()) {
                        button.click();
                        return true;
                    }
                } catch (StaleObjectException e) {
                    // Re-find in next poll.
                }
            }
            SystemClock.sleep(300);
        } while (SystemClock.elapsedRealtime() < stop);
        return false;
    }

    private static String eval(ActivityScenario<MainActivity> screen, String js) throws Exception {
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        screen.onActivity(activity -> {
            WebView web = findWeb(activity.getWindow().getDecorView());
            if (web == null) { result.set("null"); latch.countDown(); return; }
            web.evaluateJavascript(js, value -> { result.set(value); latch.countDown(); });
        });
        assertTrue("WebView JavaScript did not answer", latch.await(15, TimeUnit.SECONDS));
        return result.get();
    }

    private static WebView findWeb(View node) {
        if (node instanceof WebView) return (WebView) node;
        if (node instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) node;
            for (int i = 0; i < group.getChildCount(); i++) {
                WebView view = findWeb(group.getChildAt(i));
                if (view != null) return view;
            }
        }
        return null;
    }
}
