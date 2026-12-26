package com.dampy.history;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertNotNull;

import android.content.pm.PackageInfo;
import android.os.Build;
import android.os.SystemClock;
import android.os.ParcelFileDescriptor;
import java.io.BufferedReader;
import java.io.InputStreamReader;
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
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class NativeExportTest {
    private static final long SAVE_TIMEOUT = 240_000;
    private static final Pattern DOCUMENTS = Pattern.compile(".*\\.documentsui");
    private static final Pattern UPLOAD_PICKER = Pattern.compile(
            "^(com\\.(android|google\\.android)\\.(documentsui|providers\\.media\\.module|intentresolver)|android|com\\.google\\.android\\.apps\\.photos|com\\.android\\.gallery3d)$");
    private static final Pattern SAVE = Pattern.compile("^save$", Pattern.CASE_INSENSITIVE);

    @Test
    public void offlineStoryRoundTrip() throws Exception {
        UiDevice dev = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
        try (ActivityScenario<MainActivity> screen = ActivityScenario.launch(MainActivity.class)) {
            String phase=InstrumentationRegistry.getArguments().getString("dampyPhase");
            if ("upload-picker".equals(phase)) {
                checkUploadPickerAndBackGuard(screen, dev);
                return;
            }
            if ("upgrade-verify".equals(phase)) {
                checkUpgradePersistence(screen, dev);
                return;
            }
            if ("aplus-save".equals(phase) || "aplus-reopen".equals(phase)) {
                checkAplusDraft(screen,dev,"aplus-reopen".equals(phase));
                return;
            }
            // Each phase starts in a new process with the same app data.
            if ("reopen".equals(phase)) {
                checkColdReopen(screen, dev);
                return;
            }
            assertTrue("Expected the built-in sample on a fresh install",
                    dev.wait(Until.hasObject(By.text("The Test Harbour")),30_000));
            assertTrue("Book cover must open the native reader",tapFresh(dev,30_000,By.descStartsWith("Read book: ")));
            assertTrue(dev.wait(Until.hasObject(By.text("The survey")),15_000));
            assertTrue("Font controls must be named",
                    dev.wait(Until.hasObject(By.desc("Decrease reading text size")),10_000));
            assertTrue("Increasing text size should not navigate away",
                    tapFresh(dev,10_000,By.desc("Increase reading text size")));
            assertTrue(dev.hasObject(By.text("The survey")));
            assertTrue(tapFresh(dev,10_000,By.desc("Decrease reading text size")));
            assertTrue(tapFresh(dev,10_000,By.textStartsWith("Next")));
            assertTrue(dev.wait(Until.hasObject(By.text("The beacon")),15_000));
            assertTrue(tapFresh(dev,10_000,By.text("‹  Library")));
            assertTrue(dev.wait(Until.hasObject(By.text("Continue")),10_000));
            assertTrue("Library should name the saved chapter",
                    dev.wait(Until.hasObject(By.textContains("Continue at ")),10_000));
            int saved=0;
            for(String action:new String[]{"Book ZIP","Kindle EPUB","Print PDF"}){
                assertTrue("Missing "+action,tapFresh(dev,10_000,By.text(action)));
                saveInDownloads(dev,action);
                waitForPersistedExports(++saved);
            }
            assertTrue(tapFresh(dev,10_000,By.text("Studio")));
            awaitEditor(screen);
            assertEquals("true",eval(screen, """
                (() => {
                  const input=document.getElementById('pubManuscript');
                  input.value='Chapter 1: The survey\\n\\nA surveyor drew a quiet harbour on a test chart.';
                  input.setRangeText(' An offline edit.',input.value.length,input.value.length);
                  input.dispatchEvent(new Event('input',{bubbles:true}));
                  document.getElementById('pubSaveInputs').click();
                  return true;
                })()
                """));
            waitForJs(screen,"document.getElementById('toast').textContent==='Publishing inputs saved on this device.' && !document.getElementById('pubSaveInputs').disabled");
            dev.pressBack();
            assertTrue("Could not reopen Studio",tapFresh(dev,20_000,By.text("Studio")));
            awaitEditor(screen);
            assertEquals("Offline edit was lost","true",eval(screen,
                    "document.getElementById('pubManuscript').value.endsWith(' An offline edit.')"));
            String prepared = eval(screen, """
                (() => {
                  state.pkg.title='Dampy Android Export QA'; state.pkg.author='Test fixture';
                  document.querySelector('[data-tab="production"]').click();
                  document.getElementById('pubManuscript').value=
                    'Chapter 1: Native Save\\n\\n'+('This synthetic manuscript exercises the Android document picker. '.repeat(95));
                  document.getElementById('pubReferences').value=
                    '1 | Android export test reference (fixture only) | https://example.org/qa';
                  return document.getElementById('pubExportEpub')!==null;
                })()
                """);
            assertEquals("true",prepared);
            eval(screen,"document.getElementById('pubExportEpub').click(); true");
            saveInDownloads(dev, "Kindle EPUB");
            waitForPersistedExports(4);

            String plates = eval(screen, """
                (() => {
                  document.getElementById('pubPlateTarget').value='12';
                  document.getElementById('pubPlateProvenance').value='QA only: locally generated geometric fixture.';
                  document.getElementById('pubPrintRights').checked=true;
                  const c=document.createElement('canvas'); c.width=1500; c.height=1000;
                  const ctx=c.getContext('2d');ctx.fillStyle='#d8c9a6';ctx.fillRect(0,0,c.width,c.height);
                  ctx.fillStyle='#2f3d46';ctx.fillRect(120,110,750,550);
                  const data=c.toDataURL('image/jpeg',0.93);
                  pubPlateAssets.splice(0,pubPlateAssets.length,...Array.from({length:12},(_,i)=>({
                    name:'qa-'+i+'.jpg',data,width:1500,height:1000,type:'image/jpeg',
                    caption:'QA geometric figure '+(i+1),origin:'original',credit:'Synthetic local format test only'
                  })));
                  return pubPlateAssets.length;
                })()
                """);
            assertEquals("12",plates);
            eval(screen,"document.getElementById('pubExportPrintInterior').click(); true");
            saveInDownloads(dev, "6 x 9 print interior");
            waitForPersistedExports(5);

            eval(screen, """
                (() => {
                  const data=new Uint8Array(16*1024*1024);
                  for(let i=0;i<data.length;i++)data[i]=(i*31+7)&255;
                  saveBlob(createZipBlob([{name:'fixture.bin',data}]),'dampy-native-stream-fixture.zip');
                  return true;
                })()
                """);
            saveInDownloads(dev, "16 MB streamed export");
            waitForPersistedExports(6);
        }
    }

    private static void exportRestoredBook(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        assertEquals("\"started\"",eval(screen, """
            (() => {
              window.__dampyQaBundle='preparing';
              (async()=>{
                state.pkg.title='Dampy Android Export QA'; state.pkg.author='Test fixture';
                const check=id=>{document.getElementById(id).checked=true;};
                // Only the print assets and explicit owner confirmations need reattaching.
                document.getElementById('pubPlateProvenance').value='Synthetic format fixture only.';
                const plate=document.createElement('canvas');plate.width=1500;plate.height=1000;
                const ink=plate.getContext('2d');
                ink.fillStyle='#d8c9a6';ink.fillRect(0,0,1500,1000);
                ink.fillStyle='#2f3d46';ink.fillRect(120,110,750,550);
                const source=plate.toDataURL('image/jpeg',.93);
                pubPlateAssets.splice(0,pubPlateAssets.length,...Array.from({length:60},(_,i)=>({
                  name:'bundle-qa-'+i+'.jpg',data:source,width:1500,height:1000,type:'image/jpeg',
                  caption:'Test plate '+(i+1),origin:'original',credit:'Synthetic format test only'
                })));
                check('pubPrintRights');check('pubIllustratedEpub');check('pubAplusReviewed');
                const p=pubReadInputs(),interior=await DampyProductionPDF.build(pubCheckedPrintConfig(p,true)),pages=Math.ceil(interior.pageCount/2)*2;
                if(pages<75||pages>550)throw Error('Synthetic page count outside the hardcover fixture: '+pages);
                for(const [id,w,h] of [['pubPaperbackCoverPdf',12.25+pubSpineWidth({...p,pages}),9.25],['pubHardcoverCoverPdf',p.hcW,p.hcH]]){
                  const pdf=await PDFLib.PDFDocument.create();pdf.addPage([w*72,h*72]);
                  const files=new DataTransfer();
                  files.items.add(new File([await pdf.save()],'fixture-only.pdf',{type:'application/pdf'}));
                  document.getElementById(id).files=files.files;
                }
                check('pubWrapReviewed');
                const storyAck=document.getElementById('pubStoryReady');storyAck.checked=true;storyAck.dispatchEvent(new Event('change',{bubbles:true}));
                window.__dampyQaBundle='ready';
              })().catch(e=>{window.__dampyQaBundle='fixture error: '+e.message;});
              return 'started';
            })()
            """));
        long prepareUntil=SystemClock.elapsedRealtime()+240_000;
        String state;
        do {
            state=eval(screen,"window.__dampyQaBundle");
            if(!"\"preparing\"".equals(state))break;
            SystemClock.sleep(1_000);
        } while(SystemClock.elapsedRealtime()<prepareUntil);
        assertEquals("Android full bundle fixture did not prepare","\"ready\"",state);
        eval(screen,"document.getElementById('pubExportReviewBundle').click(); true");
        saveInDownloads(dev, "full KDP review ZIP");
        waitForPersistedExports(1);
        // Confirm that a second ZIP download is the same review package, not a reconstruction.
        dev.pressBack();
        assertTrue(dev.wait(Until.hasObject(By.text("Dampy Android Export QA")),20_000));
        screen.recreate();
        assertTrue("Saved package did not reopen offline",tapFresh(dev,20_000,By.text("Read book")));
        assertTrue("Wrong chapter after reopen",dev.wait(Until.hasObject(By.textContains("Android bundle 1")),15_000));
        assertTrue(dev.wait(Until.hasObject(By.desc("Test plate 1")),15_000));
        assertTrue(tapFresh(dev,10_000,By.text("Next illustration")));
        assertTrue(dev.wait(Until.hasObject(By.desc("Test plate 2")),15_000));
        assertTrue(tapFresh(dev,10_000,By.text("Previous illustration")));
        assertTrue(dev.wait(Until.hasObject(By.desc("Test plate 1")),15_000));
        assertTrue(tapFresh(dev,10_000,By.text("‹  Library")));
        assertTrue(tapFresh(dev,10_000,By.text("Book ZIP")));
        saveInDownloads(dev,"offline copy of the last complete ZIP", "dampy-android-offline-copy.zip");
        waitForPersistedExports(2);
    }

    private static void checkColdReopen(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        assertTrue("Relaunch fell back to the sample",
                dev.wait(Until.hasObject(By.text("Dampy Android Export QA")),30_000));
        assertTrue(tapFresh(dev,10_000,By.text("Read book")));
        assertTrue("Saved chapter missing after process restart",
                dev.wait(Until.hasObject(By.textContains("Android bundle 1")),15_000));
        assertTrue("Saved illustration did not decode",
                dev.wait(Until.hasObject(By.desc("Test plate 1")),15_000));
        assertTrue("Font increase control missing after reopen",
                tapFresh(dev,10_000,By.desc("Increase reading text size")));
        assertTrue("Font decrease control missing after reopen",
                tapFresh(dev,10_000,By.desc("Decrease reading text size")));
        assertTrue("Contents button missing after reopen",
                tapFresh(dev,10_000,By.text("Contents")));
        assertTrue("Contents dialog did not open after reopen",
                dev.wait(Until.hasObject(By.text("Chapters & sources")),10_000));
        assertTrue("Close button missing on Contents dialog",
                tapFresh(dev,10_000,By.text(Pattern.compile("^close$", Pattern.CASE_INSENSITIVE))));
        assertTrue("Contents dialog did not close",
                dev.wait(Until.gone(By.text("Chapters & sources")),10_000));
        assertTrue(tapFresh(dev,10_000,By.text("‹  Library")));
        assertTrue(tapFresh(dev,10_000,By.text("Book ZIP")));
        saveInDownloads(dev,"cold-start copy of the saved book","dampy-cold-copy.zip");
        waitForPersistedExports(1);
        assertTrue(tapFresh(dev,10_000,By.text("Kindle EPUB")));
        saveInDownloads(dev,"offline Kindle from the saved book","dampy-cold-copy.epub");
        waitForPersistedExports(2);
        assertTrue(tapFresh(dev,10_000,By.text("Print PDF")));
        saveInDownloads(dev,"offline PDF from the saved book","dampy-cold-copy.pdf");
        waitForPersistedExports(3);
        assertTrue(tapFresh(dev,10_000,By.text("Studio")));
        awaitEditor(screen);
        assertEquals("Saved book draft missing on second restart","true",eval(screen,
                "pubReadInputs().manuscript.includes('Android bundle 6') && pubAplusAssets.length===12 && !!pubCoverDataUrl"
                + " && document.getElementById('pubPlateTarget').value==='48'"
                + " && document.getElementById('pubPageCount').value==='140'"
                + " && document.getElementById('pubInteriorType').value==='cream'"
                + " && document.getElementById('pubHcWidth').value==='13.800'"
                + " && document.getElementById('pubHcHeight').value==='10.400'"
                + " && document.getElementById('pubStoryKeywords').value.includes('archaeology sources')"));
        android.util.Log.i("DampyQA", "PASS: Second cold reopen verified saved book draft and non-default publishing fields (plateTarget=48, pageCount=140, interior=cream, hcWidth=13.800, hcHeight=10.400).");
    }

    private static void checkUploadPickerAndBackGuard(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        assertTrue(tapFresh(dev, 20_000, By.text("Studio")));
        awaitEditor(screen);
        eval(screen, "document.querySelector('[data-tab=\"production\"]').click(); true");
        // Verify two real user-gesture taps on <input type="file"> open Android DocumentsUI via onShowFileChooser
        // and that cancelling DocumentsUI never locks up subsequent file-picker attempts.
        for (int attempt = 1; attempt <= 2; attempt++) {
            String tapInfo = tapWebElementById(screen, dev, "pubAplusUpload");
            boolean opened = dev.wait(Until.hasObject(By.pkg(UPLOAD_PICKER)), 20_000);
            assertTrue("onShowFileChooser did not open system picker on attempt " + attempt
                    + " (currentPkg=" + dev.getCurrentPackageName() + ", " + tapInfo + ")", opened);
            android.util.Log.i("DampyQA", "UPLOAD_PICKER cancel check attempt " + attempt + " opened pkg=" + dev.getCurrentPackageName());
            dev.pressBack();
            assertTrue("System picker did not close after cancel on attempt " + attempt
                    + " (currentPkg=" + dev.getCurrentPackageName() + ")",
                    dev.wait(Until.gone(By.pkg(UPLOAD_PICKER)), 15_000));
            assertTrue("App did not return to foreground after cancel on attempt " + attempt
                    + " (currentPkg=" + dev.getCurrentPackageName() + ")",
                    dev.wait(Until.hasObject(By.pkg("com.dampy.history")), 15_000));
            dev.waitForIdle();
        }
        android.util.Log.i("DampyQA", "PASS: Two upload-picker open+cancel attempts closed cleanly without locking up.");
        // Verify unsaved-edits back guard dialog blocks accidental dismissal when flagged true.
        eval(screen, "window.DampyAndroid.setUnsavedEdits(true); true");
        dev.pressBack();
        assertTrue("Unsaved-edits dialog did not appear",
                dev.wait(Until.hasObject(By.text("Discard unsaved edits?")), 10_000));
        assertTrue("Stay button not found on unsaved-edits dialog",
                tapFresh(dev, 10_000, By.text(Pattern.compile("^stay$", Pattern.CASE_INSENSITIVE))));
        assertEquals("Editor closed after choosing Stay", "true",
                eval(screen, "Boolean(document.getElementById('pubManuscript'))"));
        eval(screen, "window.DampyAndroid.setUnsavedEdits(false); true");
        selectCoverImageViaSystemPicker(screen, dev);
        dev.pressBack();
        assertTrue("Back did not return to library after clearing unsaved flag",
                dev.wait(Until.hasObject(By.text("Studio")), 15_000));
    }

    private static String tapWebElementById(ActivityScenario<MainActivity> screen, UiDevice dev, String elementId) throws Exception {
        eval(screen, "(() => { const el = document.getElementById('" + elementId + "'); if (!el) return false; el.scrollIntoView({behavior:'instant', block:'center'}); return true; })()");
        long settleUntil = SystemClock.elapsedRealtime() + 5_000;
        org.json.JSONObject obj = null;
        do {
            String coords = eval(screen, "(() => {"
                    + "const el = document.getElementById('" + elementId + "');"
                    + "if (!el) return '';"
                    + "const r = el.getBoundingClientRect();"
                    + "const vw = window.innerWidth || 1, vh = window.innerHeight || 1;"
                    + "const tapX = r.left + Math.min(r.width * 0.15, 48);"
                    + "const tapY = r.top + r.height * 0.5;"
                    + "const hit = document.elementFromPoint(tapX, tapY);"
                    + "const inView = r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= vh && tapX >= 0 && tapX <= vw;"
                    + "const hitMatch = !!(hit && (hit === el || el.contains(hit)));"
                    + "return JSON.stringify({inView, hitMatch, top: r.top, bottom: r.bottom, vh,"
                    + " hitTag: hit ? (hit.tagName + (hit.id ? '#' + hit.id : '')) : 'null',"
                    + " fx: tapX / vw, fy: tapY / vh});"
                    + "})()");
            if (coords != null && coords.contains("fx")) {
                String clean = coords.replaceAll("^\"|\"$", "").replace("\\\"", "\"");
                org.json.JSONObject candidate = new org.json.JSONObject(clean);
                obj = candidate;
                if (candidate.optBoolean("inView") && candidate.optBoolean("hitMatch")) {
                    break;
                }
            }
            SystemClock.sleep(150);
        } while (SystemClock.elapsedRealtime() < settleUntil);
        assertNotNull("Missing #" + elementId + " bounds", obj);
        assertTrue("#" + elementId + " not in viewport before tap: " + obj, obj.optBoolean("inView"));
        assertTrue("Tap point did not hit #" + elementId + ": " + obj, obj.optBoolean("hitMatch"));
        final double fx = obj.getDouble("fx");
        final double fy = obj.getDouble("fy");
        final int[] target = new int[2];
        screen.onActivity(activity -> {
            WebView web = findWeb(activity.getWindow().getDecorView());
            assertNotNull("WebView missing", web);
            int[] loc = new int[2];
            web.getLocationOnScreen(loc);
            target[0] = loc[0] + (int) Math.round(fx * web.getWidth());
            target[1] = loc[1] + (int) Math.round(fy * web.getHeight());
        });
        SystemClock.sleep(300);
        dev.click(target[0], target[1]);
        return "tap=" + target[0] + "," + target[1] + ", bounds=" + obj;
    }

    private static String dumpPickerHierarchy(UiDevice dev) {
        try {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            dev.dumpWindowHierarchy(out);
            String xml = out.toString("UTF-8");
            return xml.length() > 3500 ? xml.substring(0, 3500) + "...(truncated)" : xml;
        } catch (Exception e) {
            return "<dump failed: " + e.getMessage() + ">";
        }
    }

    private static void selectCoverImageViaSystemPicker(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        String expectedFile = InstrumentationRegistry.getArguments().getString("dampyPickerFile", "dampy-qa-picker.jpg");
        String expectedSha256 = InstrumentationRegistry.getArguments().getString("dampyPickerSha256", "");
        String baseStem = expectedFile.contains(".") ? expectedFile.substring(0, expectedFile.lastIndexOf('.')) : expectedFile;
        assertEquals("true", eval(screen, "(() => {"
                + "if (pubPendingDraftImages !== 0) return false;"
                + "pubCoverDataUrl = '';"
                + "const im = document.getElementById('pubCoverPreview');"
                + "if (im) { im.removeAttribute('src'); im.classList.add('hidden'); }"
                + "const ack = document.getElementById('pubStoryReady');"
                + "if (ack) { ack.checked = true; ack.dataset.title = String(state.pkg.title || '').trim(); }"
                + "window.DampyAndroid.setUnsavedEdits(false);"
                + "return pubCoverDataUrl === '';"
                + "})()"));
        String tapInfo = tapWebElementById(screen, dev, "pubCoverUpload");
        assertTrue("onShowFileChooser did not open system picker for #pubCoverUpload"
                + " (currentPkg=" + dev.getCurrentPackageName() + ", " + tapInfo + ")",
                dev.wait(Until.hasObject(By.pkg(UPLOAD_PICKER)), 20_000));
        String pickerPkg = dev.getCurrentPackageName();
        android.util.Log.i("DampyQA", "UPLOAD_PICKER selection opened pkg=" + pickerPkg + " expecting " + expectedFile);
        if (pickerPkg != null && (pickerPkg.equals("android") || pickerPkg.endsWith(".intentresolver"))) {
            boolean choseApp = tapFresh(dev, 5_000,
                    By.text(Pattern.compile("^(Files|Documents|Photos & videos|Photos|Media picker)$", Pattern.CASE_INSENSITIVE)));
            if (choseApp) {
                tapFresh(dev, 2_000, By.text(Pattern.compile("^just once$", Pattern.CASE_INSENSITIVE)));
                dev.wait(Until.hasObject(By.pkg(UPLOAD_PICKER)), 10_000);
                pickerPkg = dev.getCurrentPackageName();
                android.util.Log.i("DampyQA", "UPLOAD_PICKER chooser resolved to pkg=" + pickerPkg);
            }
        }
        boolean selected = false;
        BySelector fileText = By.textContains(baseStem);
        BySelector fileDesc = By.descContains(baseStem);
        if (dev.wait(Until.hasObject(fileText), 3_000) || dev.hasObject(fileDesc)) {
            selected = tapFresh(dev, 8_000, fileText, fileDesc);
        } else if (pickerPkg != null && pickerPkg.endsWith(".documentsui")) {
            BySelector roots = By.desc(Pattern.compile("show roots|open navigation drawer", Pattern.CASE_INSENSITIVE));
            if (dev.hasObject(roots)) {
                tapFresh(dev, 5_000, roots);
                if (!tapFresh(dev, 8_000, By.text("Downloads"))) {
                    tapFresh(dev, 6_000, By.text("Images"));
                }
            }
            selected = tapFresh(dev, 15_000, fileText, fileDesc);
        } else {
            // Android 14 PhotoPicker (com.android.providers.media.module) displays MediaStore thumbnails without filename text.
            SystemClock.sleep(1_500);
            selected = tapFresh(dev, 12_000,
                    fileText,
                    fileDesc,
                    By.res(Pattern.compile(".*:id/(icon_thumbnail|media_thumbnail|image_view)")),
                    By.desc(Pattern.compile("^(Photo|Image|Picture)\\b.*", Pattern.CASE_INSENSITIVE)));
        }
        assertTrue("Could not select " + expectedFile + " in system picker (pkg=" + pickerPkg
                + ", ui=" + dumpPickerHierarchy(dev) + ")", selected);
        if (!dev.wait(Until.gone(By.pkg(UPLOAD_PICKER)), 5_000)) {
            tapFresh(dev, 5_000,
                    By.res(Pattern.compile(".*:id/(button_add|action_done|button_select|button1)")),
                    By.text(Pattern.compile("^(add|done|select|open)(\\s*\\(\\d+\\))?$", Pattern.CASE_INSENSITIVE)));
        }
        assertTrue("System picker did not close after selecting " + expectedFile
                + " (pkg=" + dev.getCurrentPackageName() + ", ui=" + dumpPickerHierarchy(dev) + ")",
                dev.wait(Until.gone(By.pkg(UPLOAD_PICKER)), 15_000));
        assertTrue("App did not return to foreground after selecting " + expectedFile
                + " (currentPkg=" + dev.getCurrentPackageName() + ")",
                dev.wait(Until.hasObject(By.pkg("com.dampy.history")), 15_000));
        dev.waitForIdle();

        waitForJs(screen, "pubPendingDraftImages===0 && typeof pubCoverDataUrl==='string' && pubCoverDataUrl.startsWith('data:image/jpeg;base64,')");
        waitForJs(screen, "(() => { const im=document.getElementById('pubCoverPreview'); return Boolean(im && !im.classList.contains('hidden') && im.complete && im.naturalWidth>=100 && im.naturalHeight>=100); })()");
        eval(screen, "(() => {"
                + "window.__pickerQaResult='pending';"
                + "(async () => {"
                + "const im=document.getElementById('pubCoverPreview');"
                + "const ack=document.getElementById('pubStoryReady');"
                + "const bytes=dataUriToBytes(pubCoverDataUrl);"
                + "const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(b=>b.toString(16).padStart(2,'0')).join('');"
                + "window.__pickerQaResult=JSON.stringify({"
                + "  prefix: pubCoverDataUrl.slice(0,23),"
                + "  len: pubCoverDataUrl.length,"
                + "  bytes: bytes.length,"
                + "  width: im.naturalWidth,"
                + "  height: im.naturalHeight,"
                + "  storyReadyCleared: !ack.checked && !ack.dataset.title,"
                + "  sha256: digest"
                + "});"
                + "})().catch(e => { window.__pickerQaResult='error: '+e.message; });"
                + "return true;"
                + "})()");
        waitForJs(screen, "window.__pickerQaResult && window.__pickerQaResult!=='pending'");
        String rawResult = eval(screen, "window.__pickerQaResult");
        assertTrue("Picker image verification failed: " + rawResult, rawResult != null && !rawResult.startsWith("\"error:"));
        String cleanJson = rawResult.replaceAll("^\"|\"$", "").replace("\\\"", "\"");
        org.json.JSONObject res = new org.json.JSONObject(cleanJson);
        assertEquals("Unexpected data URL prefix", "data:image/jpeg;base64,", res.getString("prefix"));
        assertTrue("Picked cover image decoded too small: " + res, res.getInt("width") >= 100 && res.getInt("height") >= 100);
        assertTrue("pubCoverUpload selection did not clear pubStoryReady: " + res, res.getBoolean("storyReadyCleared"));
        if (expectedSha256 != null && !expectedSha256.isEmpty()) {
            assertEquals("Picked JPEG SHA-256 did not match pushed fixture " + expectedFile, expectedSha256, res.getString("sha256"));
        }
        dev.pressBack();
        assertTrue("Real pubCoverUpload selection did not set native unsaved-edits guard",
                dev.wait(Until.hasObject(By.text("Discard unsaved edits?")), 10_000));
        assertTrue("Stay button not found after real cover selection back press",
                tapFresh(dev, 10_000, By.text(Pattern.compile("^stay$", Pattern.CASE_INSENSITIVE))));
        assertTrue("Unsaved-edits dialog did not dismiss after Stay",
                dev.wait(Until.gone(By.text("Discard unsaved edits?")), 10_000));
        assertEquals("Editor closed after choosing Stay", "true",
                eval(screen, "Boolean(document.getElementById('pubManuscript'))"));
        eval(screen, "window.DampyAndroid.setUnsavedEdits(false); true");
        android.util.Log.i("DampyQA", "PASS: Real picker selection (" + pickerPkg + ") decoded "
                + res.getInt("width") + "x" + res.getInt("height") + " JPEG (" + res.getInt("bytes")
                + " bytes, sha256=" + res.getString("sha256") + ") into WebView and armed unsaved-edits back guard.");
    }

    /**
     * Verifies a pre-populated same-signer {@code dampy-reader} install survived {@code adb install -r}.
     * Distinct from the {@code origin/main} v4 {@code ->} v6 release-upgrade install/launch test in
     * {@code android-apk.yml} (since v4 has no {@code StudioLibrary} or {@code dampy-reader} prefs).
     */
    private static void checkUpgradePersistence(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        final long[] versionCode = new long[1];
        final String[] title = new String[1];
        screen.onActivity(activity -> {
            try {
                PackageInfo info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
                versionCode[0] = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                        ? info.getLongVersionCode()
                        : info.versionCode;
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
            title[0] = activity.getSharedPreferences("dampy-reader", android.content.Context.MODE_PRIVATE)
                    .getString("title", "");
        });
        assertTrue("Expected upgraded versionCode >= 6, got " + versionCode[0], versionCode[0] >= 6);
        assertTrue("Expected library UI after upgrade", dev.wait(Until.hasObject(By.text("Studio")), 30_000));
        assertTrue("Expected pre-populated same-signer reader SharedPreferences title after upgrade",
                title[0] != null && !title[0].isEmpty());
    }


    private static void checkAplusDraft(ActivityScenario<MainActivity> screen, UiDevice dev,
                                       boolean reopen) throws Exception {
        assertTrue(tapFresh(dev,20_000,By.text("Studio")));
        awaitEditor(screen);
        eval(screen,"document.querySelector('[data-tab=\"production\"]').click(); true");
        if (!reopen) {
            assertEquals("Saved editor text lost after process restart","true",eval(screen,
                    "document.getElementById('pubManuscript').value.endsWith(' An offline edit.')"));
            assertEquals("true",eval(screen, """
                (() => {
                  const can=document.createElement('canvas');can.width=980;can.height=720;
                  const ctx=can.getContext('2d'), pixels=ctx.createImageData(can.width,can.height);
                  let n=195;
                  for(let i=0;i<pixels.data.length;i+=4){
                    n=(Math.imul(n,1664525)+1013904223)>>>0;
                    pixels.data[i]=n>>>24;pixels.data[i+1]=n>>>16;pixels.data[i+2]=n>>>8;pixels.data[i+3]=255;
                  }
                  ctx.putImageData(pixels,0,0);
                  window.__aplusQa='loading';
                  (async()=>{
                    const jpg=()=>new Promise(r=>can.toBlob(r,'image/jpeg',.9));
                    const choose=(id,dt)=>{const node=document.getElementById(id);node.files=dt.files;node.dispatchEvent(new Event('change',{bubbles:true}));};
                    const coverCanvas=document.createElement('canvas');
                    coverCanvas.width=1600;coverCanvas.height=2560;
                    const coverContext=coverCanvas.getContext('2d');
                    coverContext.fillStyle='#304458';
                    coverContext.fillRect(0,0,coverCanvas.width,coverCanvas.height);
                    const coverJpg=await new Promise(r=>coverCanvas.toBlob(r,'image/jpeg',.93));
                    const cover=new DataTransfer();cover.items.add(new File([coverJpg],'cover.jpg',{type:'image/jpeg'}));
                    choose('pubCoverUpload',cover);
                    let weight=0;
                    const batch1=new DataTransfer(), batch2=new DataTransfer();
                    const tinyCanvas=document.createElement('canvas');
                    tinyCanvas.width=320;tinyCanvas.height=320;
                    const tinyCtx=tinyCanvas.getContext('2d');
                    tinyCtx.fillStyle='#14282c';tinyCtx.fillRect(0,0,320,320);
                    const dropImage=await new Promise(r=>tinyCanvas.toBlob(r,'image/jpeg',.7));
                    for(let i=0;i<12;i++){
                      ctx.fillStyle='rgb('+(i*20)+',0,0)';ctx.fillRect(0,0,20,20);
                      const image=await jpg();weight+=image.size;
                      const file=new File([image],'fixture-'+i+'.jpg',{type:'image/jpeg'});
                      if(i<6){
                        batch1.items.add(file);
                        if(i===5)batch1.items.add(new File([dropImage],'fixture-drop.jpg',{type:'image/jpeg'}));
                      }else{
                        batch2.items.add(file);
                      }
                    }
                    if(weight<4*1024*1024)throw Error('A+ fixture is too small to exercise old quota limit');
                    // Dispatch both overlapping batches immediately to verify queued selection ordering.
                    choose('pubAplusUpload',batch1);
                    choose('pubAplusUpload',batch2);
                    window.__aplusQa='imported';
                  })().catch(e=>{window.__aplusQa='error: '+e.message;});
                  return true;
                })()
                """));
            waitForJs(screen,"window.__aplusQa==='imported' && pubPendingDraftImages===0 && pubAplusAssets.length===13 && !!pubCoverDataUrl");
            assertEquals("true",eval(screen, """
                (() => {
                  const expectedOrder=['fixture-0.jpg','fixture-1.jpg','fixture-2.jpg','fixture-3.jpg','fixture-4.jpg','fixture-5.jpg','fixture-drop.jpg','fixture-6.jpg','fixture-7.jpg','fixture-8.jpg','fixture-9.jpg','fixture-10.jpg','fixture-11.jpg'];
                  if(JSON.stringify(pubAplusAssets.map(a=>a.name))!==JSON.stringify(expectedOrder))return false;
                  const aplusAck=document.getElementById('pubAplusReviewed');
                  const storyAck=document.getElementById('pubStoryReady');
                  aplusAck.checked=true;storyAck.checked=true;storyAck.dataset.title=String(state.pkg.title||'').trim();
                  window.DampyAndroid.setUnsavedEdits(false);
                  const removeMid=document.querySelector('#pubAplusList [data-remove-aplus="6"]');
                  if(!removeMid)return false;
                  removeMid.click();
                  const remaining=['fixture-0.jpg','fixture-1.jpg','fixture-2.jpg','fixture-3.jpg','fixture-4.jpg','fixture-5.jpg','fixture-6.jpg','fixture-7.jpg','fixture-8.jpg','fixture-9.jpg','fixture-10.jpg','fixture-11.jpg'];
                  if(pubAplusAssets.length!==12||document.querySelectorAll('#pubAplusList [data-remove-aplus]').length!==12)return false;
                  if(JSON.stringify(pubAplusAssets.map(a=>a.name))!==JSON.stringify(remaining))return false;
                  return !aplusAck.checked&&!storyAck.checked&&!storyAck.dataset.title;
                })()
                """));
            dev.pressBack();
            assertTrue("A+ Remove did not set native unsaved-edits guard",
                    dev.wait(Until.hasObject(By.text("Discard unsaved edits?")), 10_000));
            assertTrue("Stay button not found after A+ Remove back press",
                    tapFresh(dev, 10_000, By.text(Pattern.compile("^stay$", Pattern.CASE_INSENSITIVE))));
            assertTrue("Unsaved-edits dialog did not dismiss after Stay",
                    dev.wait(Until.gone(By.text("Discard unsaved edits?")), 10_000));
            assertEquals("true",eval(screen, """
                (() => {
                  const aplusAck=document.getElementById('pubAplusReviewed');
                  const storyAck=document.getElementById('pubStoryReady');
                  aplusAck.checked=true;storyAck.checked=true;storyAck.dataset.title=String(state.pkg.title||'').trim();
                  const modInput=document.querySelector('#pubAplusList input[data-aplus="module"][data-id="0"]');
                  if(!modInput||pubAplusAssets.length!==12)return false;
                  modInput.value='5';modInput.dispatchEvent(new Event('input',{bubbles:true}));
                  if(pubAplusAssets[0].module!=='5'||aplusAck.checked||storyAck.checked||storyAck.dataset.title)return false;
                  modInput.value='1';modInput.dispatchEvent(new Event('input',{bubbles:true}));
                  return pubAplusAssets[0].module==='1';
                })()
                """));
            assertEquals("true",eval(screen, """
                (() => {
                  const storyAck=document.getElementById('pubStoryReady');
                  const wrapAck=document.getElementById('pubWrapReviewed');
                  const pageNode=document.getElementById('pubPageCount');
                  const targetNode=document.getElementById('pubPlateTarget');
                  const origPages=pageNode.value,origTarget=targetNode.value;
                  const resetAcks=()=>{storyAck.checked=true;storyAck.dataset.title=String(state.pkg.title||'').trim();wrapAck.checked=true;window.DampyAndroid.setUnsavedEdits(false);};
                  for(const [id,val,ev,checkWrap] of [
                    ['pubInteriorType','cream','change',true],
                    ['pubHcWidth','13.500','change',true],
                    ['pubHcHeight','10.250','change',true],
                    ['pubEditionLayout','collector_hc','change',true],
                    ['pubEditionScope','paperback_only','change',true]
                  ]){
                    const el=document.getElementById(id),orig=el.value;
                    resetAcks();el.value=val;el.dispatchEvent(new Event(ev,{bubbles:true}));
                    const cleared=!storyAck.checked&&!storyAck.dataset.title&&(!checkWrap||!wrapAck.checked);
                    el.value=orig;
                    if(!cleared)return false;
                  }
                  const pass=document.getElementById('pubCoverPassthrough'),origPass=pass.checked;
                  resetAcks();pass.checked=!origPass;pass.dispatchEvent(new Event('change',{bubbles:true}));
                  const passCleared=!storyAck.checked&&!storyAck.dataset.title;
                  pass.checked=origPass;
                  if(!passCleared)return false;
                  resetAcks();targetNode.value='48';targetNode.dispatchEvent(new Event('input',{bubbles:true}));
                  const targetOk=!storyAck.checked&&!storyAck.dataset.title&&!wrapAck.checked;
                  targetNode.value=origTarget;pageNode.value=origPages;pubRenderPlates();
                  return targetOk;
                })()
                """));
            dev.pressBack();
            assertTrue("pubPlateTarget input did not set native unsaved-edits guard",
                    dev.wait(Until.hasObject(By.text("Discard unsaved edits?")), 10_000));
            assertTrue("Stay button not found after pubPlateTarget back press",
                    tapFresh(dev, 10_000, By.text(Pattern.compile("^stay$", Pattern.CASE_INSENSITIVE))));
            assertTrue("Unsaved-edits dialog did not dismiss after Stay",
                    dev.wait(Until.gone(By.text("Discard unsaved edits?")), 10_000));
            assertEquals("true",eval(screen, """
                (() => {
                  const storyAck=document.getElementById('pubStoryReady');
                  const wrapAck=document.getElementById('pubWrapReviewed');
                  const pageNode=document.getElementById('pubPageCount'),origPages=pageNode.value;
                  storyAck.checked=true;storyAck.dataset.title=String(state.pkg.title||'').trim();
                  wrapAck.checked=true;window.DampyAndroid.setUnsavedEdits(false);
                  pageNode.value='140';pageNode.dispatchEvent(new Event('change',{bubbles:true}));
                  const ok=!storyAck.checked&&!storyAck.dataset.title&&!wrapAck.checked;
                  pageNode.value=origPages;
                  return ok;
                })()
                """));
            dev.pressBack();
            assertTrue("pubPageCount change did not set native unsaved-edits guard",
                    dev.wait(Until.hasObject(By.text("Discard unsaved edits?")), 10_000));
            assertTrue("Stay button not found after pubPageCount back press",
                    tapFresh(dev, 10_000, By.text(Pattern.compile("^stay$", Pattern.CASE_INSENSITIVE))));
            assertTrue("Unsaved-edits dialog did not dismiss after Stay",
                    dev.wait(Until.gone(By.text("Discard unsaved edits?")), 10_000));
            assertEquals("true",eval(screen, """
                (() => {
                  localStorage.setItem('dampy_pub_inputs',JSON.stringify({manuscript:'Legacy fixture untouched'}));
                  const set=(id,v)=>{document.getElementById(id).value=v;};
                  const sentence='This synthetic book validates native export without private manuscripts, live cover artwork, or retailer access. ';
                  const chapterBody=Array.from({length:12},()=>sentence.repeat(24)).join('\\n\\n');
                  set('pubManuscript',Array.from({length:6},(_,i)=>'Chapter '+(i+1)+': Android bundle '+(i+1)+'\\n\\n'+chapterBody).join('\\n\\n'));
                  set('pubReferences',pubSplitChapters(pubReadInputs().manuscript).map((c,i)=>(i+1)+' | Synthetic bibliography '+i+' | https://example.org/native-fixture/'+i).join('\\n'));
                  set('pubPlateTarget','48');
                  set('pubPageCount','140');
                  set('pubInteriorType','cream');
                  set('pubHcWidth','13.800');set('pubHcHeight','10.400');
                  set('pubStoryDescription','A synthetic history story used to test a single KDP review package on Android.');
                  set('pubStoryKeywords','ancient history\\narchaeology sources\\nhistory illustration');
                  document.getElementById('pubAplusCopy').value='Synthetic A+ editorial layout.';
                  if(!pubAplusAssets.every((a,i)=>a.name==='fixture-'+i+'.jpg'))return false;
                  for(const a of pubAplusAssets){
                    const i=Number(a.name.match(/[0-9]+/)[0]);
                    Object.assign(a,{layout:'three',module:String(1+Math.floor(i/3)),alt:'Synthetic illustration '+i});
                  }
                  // Record input order and exact data signatures for verification after restart.
                  (async()=>{
                    const fingerprint=async u=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',dataUriToBytes(u))));
                    const signature=await Promise.all([pubCoverDataUrl,...pubAplusAssets.map(a=>a.data)].map(fingerprint));
                    localStorage.setItem('dampyAplusTestSignatures',JSON.stringify({signature,names:pubAplusAssets.map(a=>a.name)}));
                    document.getElementById('pubSaveInputs').click();
                  })().catch(e=>{window.__aplusQa='error: '+e.message;});
                  return true;
                })()
                """));
            waitForJs(screen,"document.getElementById('toast').textContent==='Publishing inputs saved on this device.' && !document.getElementById('pubSaveInputs').disabled");
            eval(screen, """
                (() => {
                  const open=IDBDatabase.prototype.transaction;
                  IDBDatabase.prototype.transaction=function(...args){
                    const tx=open.apply(this,args);
                    if(args[1]==='readwrite'){
                      const get=tx.objectStore.bind(tx);
                      tx.objectStore=function(name){
                        const store=get(name),put=store.put.bind(store);
                        store.put=(...values)=>{const request=put(...values);tx.abort();return request;};
                        return store;
                      };
                    }
                    return tx;
                  };
                  document.getElementById('pubManuscript').value='Do not keep this aborted save';
                  document.getElementById('pubSaveInputs').click();
                  return true;
                })()
                """);
            waitForJs(screen,"document.getElementById('toast').textContent.includes('were not saved') && !document.getElementById('pubSaveInputs').disabled");
            // Pause while WebView is still alive so Chromium flushes async localStorage
            // writes (dampy_pub_inputs, dampyAplusTestSignatures) before teardown.
            dev.pressHome();
            dev.waitForIdle();
            SystemClock.sleep(5_500);
            return;
        }
        assertEquals("true",eval(screen, """
            (() => {
              window.__aplusQa='checking';
              (async()=>{
                const legacyRaw=localStorage.getItem('dampy_pub_inputs');
                const originalRaw=localStorage.getItem('dampyAplusTestSignatures');
                if(!legacyRaw||!originalRaw)
                  throw Error('Missing localStorage fixture (keys='+Object.keys(localStorage).join(',')+')');
                if(!pubReadInputs().manuscript.includes('Android bundle 6')||
                   !pubReadInputs().references.includes('https://example.org/native-fixture/5')||
                   !document.getElementById('pubStoryDescription').value.startsWith('A synthetic history story')||
                   !document.getElementById('pubStoryKeywords').value.includes('archaeology sources')||
                   document.getElementById('pubAplusCopy').value!=='Synthetic A+ editorial layout.'||
                   document.getElementById('pubPlateTarget').value!=='48'||
                   document.getElementById('pubPageCount').value!=='140'||
                   document.getElementById('pubInteriorType').value!=='cream'||
                   document.getElementById('pubHcWidth').value!=='13.800'||
                   document.getElementById('pubHcHeight').value!=='10.400'||
                   JSON.parse(legacyRaw).manuscript!=='Legacy fixture untouched')
                  throw Error('Draft text, publishing fields, or old backup changed');
                if(!pubCoverDataUrl||pubAplusAssets.length!==12)throw Error('Cover/A+ artwork missing');
                const original=JSON.parse(originalRaw);
                const fp=async u=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',dataUriToBytes(u))));
                const signature=await Promise.all([pubCoverDataUrl,...pubAplusAssets.map(a=>a.data)].map(fp));
                if(JSON.stringify(signature)!==JSON.stringify(original.signature)||
                   JSON.stringify(pubAplusAssets.map(a=>a.name))!==JSON.stringify(original.names))
                  throw Error('Artwork bytes or input order changed');
                for(const a of pubAplusAssets){
                  const i=Number(a.name.match(/[0-9]+/)[0]);
                  if(a.layout!=='three'||a.module!==String(1+Math.floor(i/3))||a.alt!=='Synthetic illustration '+i)
                    throw Error('A+ module/alt text changed');
                }
                window.__aplusQa='verified';
              })().catch(e=>{window.__aplusQa='error: '+e.message;});
              return true;
            })()
            """));
        waitForJs(screen,"window.__aplusQa==='verified'");
        android.util.Log.i("DampyQA", "PASS: aplus-reopen verified explicit Save inputs draft (manuscript, references, description, keywords, A+ copy, cover, 12 A+ images, plateTarget=48, pageCount=140, interior=cream, hcWidth=13.800, hcHeight=10.400).");
        // Restore combined PB+HC review bundle inputs in memory without saving so IndexedDB retains 48/140/cream for reopen.
        assertEquals("true", eval(screen, "(() => {"
                + "document.getElementById('pubPlateTarget').value='60';"
                + "document.getElementById('pubPageCount').value='128';"
                + "document.getElementById('pubInteriorType').value='premium';"
                + "return pubReadInputs().plateTarget===60 && pubReadInputs().pages===128 && pubReadInputs().interior==='premium';"
                + "})()"));
        exportRestoredBook(screen,dev);
    }

    private static void waitForJs(ActivityScenario<MainActivity> screen,String truth) throws Exception {
        long deadline=SystemClock.elapsedRealtime()+45_000;
        do {
            if ("true".equals(eval(screen,"Boolean("+truth+")"))) return;
            String state=eval(screen,"window.__aplusQa");
            assertTrue("A+ fixture: "+state,state==null||!state.startsWith("\"error:"));
            SystemClock.sleep(250);
        } while (SystemClock.elapsedRealtime()<deadline);
        throw new AssertionError("Timed out: "+truth+" (state "+eval(screen,"window.__aplusQa")+")");
    }


    private static void saveInDownloads(UiDevice dev,String label) {
        saveInDownloads(dev,label,null);
    }

    private static void saveInDownloads(UiDevice dev,String label,String filename) {
        assertTrue(label+" did not open Android's document picker",
            dev.wait(Until.hasObject(By.pkg(DOCUMENTS)), SAVE_TIMEOUT));
        BySelector roots=By.desc(Pattern.compile("show roots|open navigation drawer",Pattern.CASE_INSENSITIVE));
        if(dev.hasObject(roots)){
            // DocumentsUI redraws the drawer after opening it; recycle stale accessibility nodes.
            assertTrue("Could not open the Android storage locations",tapFresh(dev,5_000,roots));
            assertTrue("Could not select Downloads",tapFresh(dev,12_000,By.text("Downloads")));
        }
        if(filename!=null){
            UiObject2 field=dev.wait(Until.findObject(By.clazz("android.widget.EditText")),10_000);
            assertNotNull("The Android document picker filename field is unavailable",field);
            field.setText(filename);
        }
        assertTrue("The native Save button is unavailable for "+label,
            tapFresh(dev,12_000,By.res(Pattern.compile(".*:id/(action_menu_save|action_save)")),By.text(SAVE),By.desc(SAVE)));
        assertTrue("The Android document picker did not close after saving "+label,
            dev.wait(Until.gone(By.pkg(DOCUMENTS)),20_000));
        dev.waitForIdle();
    }

    private static boolean tapFresh(UiDevice dev,long timeout,BySelector... candidates){
        long stop=SystemClock.elapsedRealtime()+timeout;
        do {
            for(BySelector selector:candidates){
                try {
                    UiObject2 button=dev.findObject(selector);
                    if(button!=null && button.isEnabled()){
                        button.click();
                        return true;
                    }
                } catch(StaleObjectException e){
                    // Re-find the element in the next poll instead of reusing stale bounds.
                }
            }
            SystemClock.sleep(300);
        } while(SystemClock.elapsedRealtime()<stop);
        return false;
    }

    private static void waitForPersistedExports(int expected) throws Exception {
        long until=SystemClock.elapsedRealtime()+20_000;
        do {
            int completed=0;
            ParcelFileDescriptor fd=InstrumentationRegistry.getInstrumentation().getUiAutomation()
                .executeShellCommand("logcat -d -s DampyWeb:I");
            try(BufferedReader in=new BufferedReader(new InputStreamReader(new ParcelFileDescriptor.AutoCloseInputStream(fd)))){
                for(String line;(line=in.readLine())!=null;)if(line.endsWith("DAMPY_EXPORT_SAVED"))completed++;
            }
            if(completed>=expected)return;
            SystemClock.sleep(400);
        }while(SystemClock.elapsedRealtime()<until);
        throw new AssertionError("Android destination did not confirm completed export "+expected);
    }

    private static void awaitEditor(ActivityScenario<MainActivity> screen) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 45_000;
        boolean ready = false;
        do {
            String answer = eval(screen, "Boolean(document.getElementById('pubManuscript')?.getClientRects().length && !document.getElementById('pubSaveInputs')?.disabled && document.getElementById('pubExportEpub') && window.DampyAndroid && window.DampyProductionPDF)");
            ready = "true".equals(answer);
            if (!ready) SystemClock.sleep(500);
        } while (!ready && SystemClock.elapsedRealtime() < deadline);
        assertTrue("Bundled production WebView did not become ready", ready);
    }

    private static String eval(ActivityScenario<MainActivity> screen,String js) throws Exception {
        CountDownLatch latch=new CountDownLatch(1);
        AtomicReference<String> result=new AtomicReference<>();
        screen.onActivity(activity -> {
            WebView web=findWeb(activity.getWindow().getDecorView());
            if(web==null){result.set("null");latch.countDown();return;}
            web.evaluateJavascript(js,value->{result.set(value);latch.countDown();});
        });
        assertTrue("WebView JavaScript did not answer",latch.await(15,TimeUnit.SECONDS));
        return result.get();
    }

    private static WebView findWeb(View node) {
        if(node instanceof WebView)return (WebView)node;
        if(node instanceof ViewGroup){
            ViewGroup group=(ViewGroup)node;
            for(int i=0;i<group.getChildCount();i++){
                WebView view=findWeb(group.getChildAt(i));
                if(view!=null)return view;
            }
        }
        return null;
    }
}
