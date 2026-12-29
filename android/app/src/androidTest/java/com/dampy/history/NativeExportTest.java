package com.dampy.history;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertNotNull;

import android.content.pm.PackageInfo;
import android.graphics.Rect;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import android.os.ParcelFileDescriptor;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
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
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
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
            if ("aplus-picker".equals(phase)) {
                selectTwelveAplusImagesViaSystemPicker(screen, dev);
                return;
            }
            if ("aplus-picker-reopen".equals(phase)) {
                checkAplusPickerReopen(screen, dev);
                return;
            }
            if ("upgrade-verify".equals(phase)) {
                checkUpgradePersistence(screen, dev);
                return;
            }
            if ("autosave-edit".equals(phase) || "autosave-reopen".equals(phase)) {
                checkAutosave(screen, dev, "autosave-reopen".equals(phase));
                return;
            }
            if ("storage-full".equals(phase)) {
                checkStorageFullWarning(screen, dev);
                return;
            }
            if ("corrupt-save-arm".equals(phase) || "corrupt-save-check".equals(phase)) {
                checkDamagedSavedEdition(dev, "corrupt-save-check".equals(phase));
                return;
            }
            if ("upgrade-seed".equals(phase)) {
                seedOlderVersionDraft(screen);
                return;
            }
            if ("upgrade-data-verify".equals(phase)) {
                checkUpgradedDraft(screen, dev);
                return;
            }
            if ("legacy-export".equals(phase)) {
                exportFromVersion110(screen, dev);
                return;
            }
            if ("legacy-restore".equals(phase)) {
                restoreVersion110Exports(screen, dev);
                return;
            }
            if ("aplus-save".equals(phase) || "aplus-reopen".equals(phase)) {
                checkAplusDraft(screen,dev,"aplus-reopen".equals(phase));
                return;
            }
            if ("picked-files".equals(phase) || "picked-files-reopen".equals(phase)) {
                PickedFilesCheck.run(screen, dev, "picked-files-reopen".equals(phase));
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
        // Verify Research (trends), Royalties (revenue), and Pipeline (weekly) tabs + runResult API inside WebView.
        assertEquals("Research/Royalties/Pipeline tabs or runResult API failed", "true", eval(screen, """
                (() => {
                  const okTab = (tab, id) => {
                    const btn = document.querySelector('[data-tab="' + tab + '"]');
                    const sec = document.getElementById(id);
                    if (!btn || !sec) return false;
                    btn.click();
                    return !sec.classList.contains('hidden') && sec.textContent.trim().length > 80;
                  };
                  const r1 = okTab('trends', 'view-trends');
                  const r2 = okTab('revenue', 'view-revenue');
                  const r3 = okTab('weekly', 'view-weekly');
                  const hasRunResult = Boolean(window.DampyPublishing && typeof window.DampyPublishing.runResult === 'function');
                  const hasIndia = Boolean(window.DampyRoyalty && typeof window.DampyRoyalty.estimate === 'function');
                  return r1 && r2 && r3 && hasRunResult && hasIndia;
                })()
                """));
        android.util.Log.i("DampyQA", "PASS: Research, Royalties, and Pipeline tabs opened cleanly inside WebView with DampyPublishing.runResult and DampyRoyalty.estimate.");
        // Verify WorkManager unique periodic weekly research job is scheduled once and stays deduplicated.
        android.content.Context appCtx = InstrumentationRegistry.getInstrumentation().getTargetContext().getApplicationContext();
        WeeklyResearchScheduler.ensureScheduled(appCtx);
        java.util.List<androidx.work.WorkInfo> infos = androidx.work.WorkManager.getInstance(appCtx)
                .getWorkInfosForUniqueWork(WeeklyResearchScheduler.PERIODIC_WORK_NAME)
                .get(10, TimeUnit.SECONDS);
        assertEquals("Expected exactly one unique periodic weekly research job", 1, infos.size());
        androidx.work.WorkInfo.State workState = infos.get(0).getState();
        assertTrue("Unexpected weekly research WorkManager state: " + workState,
                workState == androidx.work.WorkInfo.State.ENQUEUED
                        || workState == androidx.work.WorkInfo.State.RUNNING
                        || workState == androidx.work.WorkInfo.State.BLOCKED);
        assertEquals("Expected Brand Assets v2 launcher icon",
                R.mipmap.dampy_brand_launcher, appCtx.getApplicationInfo().icon);
        android.util.Log.i("DampyQA", "PASS: WorkManager periodic job deduplicated (count=1, state=" + workState + ") and Brand v2 launcher icon active.");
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

    static String tapWebElementById(ActivityScenario<MainActivity> screen, UiDevice dev, String elementId) throws Exception {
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

        long coverDeadline = SystemClock.elapsedRealtime() + 45_000;
        while (!"true".equals(eval(screen, "pubPendingDraftImages===0 && typeof pubCoverDataUrl==='string' && pubCoverDataUrl.startsWith('data:image/jpeg;base64,')"))) {
            if (SystemClock.elapsedRealtime() >= coverDeadline) {
                String diag = eval(screen, "JSON.stringify({pending:pubPendingDraftImages,coverPrefix:String(pubCoverDataUrl||'').slice(0,32),coverLen:String(pubCoverDataUrl||'').length,filesLen:(document.getElementById('pubCoverUpload')?.files||[]).length,toast:document.getElementById('toast')?.textContent||'',active:document.activeElement?.id||document.activeElement?.tagName||''})");
                throw new AssertionError("Timed out waiting for picked cover JPEG decode: " + diag);
            }
            SystemClock.sleep(250);
        }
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
        // With PR #22, the actual picker selection is autosaved after a short idle period.
        // Don't require an unsaved dialog once data has been committed. The independent
        // Stay/back-guard test above still proves the guard when edits really are pending.
        eval(screen, """
            (() => {
              window.__pickerPersisted='pending';
              (async()=>{
                const digest=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))).map(b=>b.toString(16).padStart(2,'0')).join('');
                const expected=JSON.parse(window.__pickerQaResult).sha256;
                for(let i=0;i<80;i++){
                  const saved=await pubDraftRequest('readonly');
                  if(saved?.cover && await digest(saved.cover)===expected){
                    await pubDraftWrite;
                    if(!pubDirty){window.__pickerPersisted=expected;return;}
                  }
                  await new Promise(resolve=>setTimeout(resolve,250));
                }
                throw Error('Picked cover not autosaved');
              })().catch(e=>{window.__pickerPersisted='error: '+e.message;});
              return true;
            })()
            """);
        waitForJs(screen, "window.__pickerPersisted && window.__pickerPersisted!=='pending'");
        String persisted = eval(screen, "window.__pickerPersisted");
        assertEquals("Real picker selected cover did not autosave intact", res.getString("sha256"),
                persisted.replaceAll("^\"|\"$", ""));
        android.util.Log.i("DampyQA", "PASS: Real picker selection (" + pickerPkg + ") decoded "
                + res.getInt("width") + "x" + res.getInt("height") + " JPEG (" + res.getInt("bytes")
                + " bytes, sha256=" + res.getString("sha256") + ") and autosaved the identical cover.");
    }

    private static List<Rect> collectPickerThumbnailRects(UiDevice dev) {
        BySelector thumbSel = By.res(Pattern.compile(".*:id/(icon_thumbnail|media_thumbnail|image_view)"));
        List<Rect> rects = new ArrayList<>();
        List<UiObject2> nodes = dev.findObjects(thumbSel);
        for (UiObject2 node : nodes) {
            try {
                Rect b = node.getVisibleBounds();
                if (b.width() < 80 || b.height() < 80) continue;
                int cx = b.centerX(), cy = b.centerY();
                boolean dup = false;
                for (Rect existing : rects) {
                    if (Math.abs(existing.centerX() - cx) < 24 && Math.abs(existing.centerY() - cy) < 24) {
                        dup = true;
                        break;
                    }
                }
                if (!dup) rects.add(new Rect(b));
            } catch (StaleObjectException e) {
                // Retry on next poll if PhotoPicker is animating thumbnails into place.
            }
        }
        rects.sort((a, b) -> {
            int rowTol = Math.max(40, Math.min(a.height(), b.height()) / 2);
            if (Math.abs(a.centerY() - b.centerY()) > rowTol) {
                return Integer.compare(a.centerY(), b.centerY());
            }
            return Integer.compare(a.centerX(), b.centerX());
        });
        return rects;
    }

    private static boolean waitForPhotoPickerCount(UiDevice dev, int expectedCount, long timeoutMs) {
        Pattern countPat = Pattern.compile("^(add|done|select|open)\\s*\\(" + expectedCount + "\\)$",
                Pattern.CASE_INSENSITIVE);
        Pattern countDesc = Pattern.compile("\\b" + expectedCount + "\\b");
        long deadline = SystemClock.elapsedRealtime() + timeoutMs;
        while (SystemClock.elapsedRealtime() < deadline) {
            if (dev.hasObject(By.text(countPat))) return true;
            UiObject2 btn = dev.findObject(By.res(Pattern.compile(".*:id/(button_add|action_done|button_select|button1)")));
            if (btn != null) {
                try {
                    String text = btn.getText();
                    String desc = btn.getContentDescription();
                    if ((text != null && countDesc.matcher(text).find())
                            || (desc != null && countDesc.matcher(desc).find())) {
                        return true;
                    }
                } catch (StaleObjectException e) {
                    // Re-read button next cycle.
                }
            }
            SystemClock.sleep(200);
        }
        return false;
    }

    private static void selectTwelveAplusImagesViaSystemPicker(ActivityScenario<MainActivity> screen,
                                                               UiDevice dev) throws Exception {
        String namesArg = InstrumentationRegistry.getArguments().getString("dampyAplusNames", "");
        String hashesArg = InstrumentationRegistry.getArguments().getString("dampyAplusSha256s", "");
        List<String> expectedNames = Arrays.asList(namesArg.split(","));
        List<String> expectedHashes = Arrays.asList(hashesArg.split(","));
        assertEquals("Expected 12 dampyAplusNames fixtures, got: " + namesArg, 12, expectedNames.size());
        assertEquals("Expected 12 dampyAplusSha256s fixtures, got: " + hashesArg, 12, expectedHashes.size());
        Set<String> expectedHashSet = new HashSet<>(expectedHashes);
        assertEquals("Fixture SHA-256 list must contain 12 distinct hashes", 12, expectedHashSet.size());
        Map<String, Integer> hashToFixtureIndex = new HashMap<>();
        for (int i = 0; i < expectedHashes.size(); i++) {
            hashToFixtureIndex.put(expectedHashes.get(i), i);
        }

        assertTrue(tapFresh(dev, 20_000, By.text("Studio")));
        awaitEditor(screen);
        eval(screen, "document.querySelector('[data-tab=\"production\"]').click(); true");

        // Clear any prior canvas A+ fixtures and commit the empty state before picking 12 real files.
        eval(screen, """
            (() => {
              window.__aplusPickerReset='pending';
              (async()=>{
                pubAplusAssets=[];
                pubRenderAplus();
                pubSetUnsaved(true);
                await pubWriteDraft();
                const saved=await pubDraftRequest('readonly');
                if(pubDirty || pubAplusAssets.length!==0 || (saved?.aplusAssets||[]).length!==0){
                  throw Error('Failed to persist empty A+ list before picker test');
                }
                const aplusAck=document.getElementById('pubAplusReviewed');
                const storyAck=document.getElementById('pubStoryReady');
                if(aplusAck) aplusAck.checked=true;
                if(storyAck){ storyAck.checked=true; storyAck.dataset.title=String(state.pkg.title||'').trim(); }
                window.DampyAndroid.setUnsavedEdits(false);
                window.__aplusPickerReset='ok';
              })().catch(e=>{window.__aplusPickerReset='error: '+e.message;});
              return true;
            })()
            """);
        waitForJs(screen, "window.__aplusPickerReset && window.__aplusPickerReset!=='pending'");
        assertEquals("Could not reset A+ list before real picker test", "\"ok\"",
                eval(screen, "window.__aplusPickerReset"));

        String tapInfo = tapWebElementById(screen, dev, "pubAplusUpload");
        assertTrue("onShowFileChooser did not open system picker for #pubAplusUpload"
                + " (currentPkg=" + dev.getCurrentPackageName() + ", " + tapInfo + ")",
                dev.wait(Until.hasObject(By.pkg(UPLOAD_PICKER)), 20_000));
        String pickerPkg = dev.getCurrentPackageName();
        Log.i("DampyQA", "APLUS_PICKER opened pkg=" + pickerPkg);
        if (pickerPkg != null && (pickerPkg.equals("android") || pickerPkg.endsWith(".intentresolver"))) {
            boolean choseApp = tapFresh(dev, 5_000,
                    By.text(Pattern.compile("^(Files|Documents|Photos & videos|Photos|Media picker)$", Pattern.CASE_INSENSITIVE)));
            if (choseApp) {
                tapFresh(dev, 2_000, By.text(Pattern.compile("^just once$", Pattern.CASE_INSENSITIVE)));
                dev.wait(Until.hasObject(By.pkg(UPLOAD_PICKER)), 10_000);
                pickerPkg = dev.getCurrentPackageName();
                Log.i("DampyQA", "APLUS_PICKER chooser resolved to pkg=" + pickerPkg);
            }
        }

        // Deliberate non-monotonic selection plan: swap the second and third item in each row of 3.
        int[] gridTapPlan = {0, 2, 1, 3, 5, 4, 6, 8, 7, 9, 11, 10};
        // MediaStore fixtures 01..12 were pushed with ascending mtime/_id, so PhotoPicker (DESC)
        // displays fixture 12 (index 11) at grid slot 0 down to fixture 01 (index 0) at slot 11.
        List<Integer> expectedFixtureOrder = new ArrayList<>();
        for (int slot : gridTapPlan) {
            expectedFixtureOrder.add(11 - slot);
        }

        if (pickerPkg != null && pickerPkg.endsWith(".documentsui")) {
            BySelector roots = By.desc(Pattern.compile("show roots|open navigation drawer", Pattern.CASE_INSENSITIVE));
            if (dev.hasObject(roots)) {
                tapFresh(dev, 5_000, roots);
                if (!tapFresh(dev, 8_000, By.text("Images"))) {
                    tapFresh(dev, 6_000, By.text("Downloads"));
                }
            }
            for (int step = 0; step < expectedFixtureOrder.size(); step++) {
                String stem = expectedNames.get(expectedFixtureOrder.get(step)).replaceFirst("\\.[^.]+$", "");
                UiObject2 item = dev.wait(Until.findObject(By.textContains(stem)), 10_000);
                if (item == null) item = dev.wait(Until.findObject(By.descContains(stem)), 5_000);
                assertNotNull("DocumentsUI missing A+ item " + stem + " (ui=" + dumpPickerHierarchy(dev) + ")", item);
                if (step == 0) item.longClick();
                else item.click();
                SystemClock.sleep(300);
            }
            assertTrue("DocumentsUI Select button unavailable",
                    tapFresh(dev, 8_000,
                            By.res(Pattern.compile(".*:id/(action_menu_select|button_select|button1)")),
                            By.text(Pattern.compile("^(select|open|done|add)(\\s*\\(12\\))?$", Pattern.CASE_INSENSITIVE))));
        } else {
            assertTrue("PhotoPicker thumbnails did not appear (pkg=" + pickerPkg
                    + ", ui=" + dumpPickerHierarchy(dev) + ")",
                    dev.wait(Until.hasObject(By.res(Pattern.compile(".*:id/(icon_thumbnail|media_thumbnail|image_view)"))), 15_000));
            SystemClock.sleep(1_500);
            List<Rect> tiles = Collections.emptyList();
            long waitTilesUntil = SystemClock.elapsedRealtime() + 8_000;
            while (SystemClock.elapsedRealtime() < waitTilesUntil) {
                tiles = collectPickerThumbnailRects(dev);
                if (tiles.size() >= 12) break;
                SystemClock.sleep(400);
            }
            Log.i("DampyQA", "APLUS_PICKER display=" + dev.getDisplayWidth() + "x" + dev.getDisplayHeight()
                    + " visibleTiles=" + tiles.size() + " bounds=" + tiles);
            assertTrue("Expected all 12 distinct PhotoPicker thumbnails on screen for deterministic order verification, found "
                    + tiles.size() + " (pkg=" + pickerPkg + ", ui=" + dumpPickerHierarchy(dev) + ")",
                    tiles.size() == 12);
            int w = dev.getDisplayWidth();
            int h = dev.getDisplayHeight();
            boolean scrolledToBottom = false;
            BySelector addBarSel = By.res(Pattern.compile(".*:id/(button_add|action_done|button_select|button1|preview_button|selected_items_count)"));
            for (int step = 0; step < gridTapPlan.length; step++) {
                int slot = gridTapPlan[step];
                int idx = scrolledToBottom ? (tiles.size() - (12 - slot)) : slot;
                Rect r = tiles.get(idx);
                if (!scrolledToBottom) {
                    int addBarTop = h - 72;
                    for (UiObject2 barNode : dev.findObjects(addBarSel)) {
                        try {
                            Rect bb = barNode.getVisibleBounds();
                            if (bb.top > h / 2 && bb.top < addBarTop) addBarTop = bb.top;
                        } catch (StaleObjectException e) {
                            // Ignore transient animation state.
                        }
                    }
                    if (r.centerY() >= addBarTop - 20 || r.bottom >= addBarTop - 8) {
                        for (int swipe = 0; swipe < 3; swipe++) {
                            dev.swipe(w / 2, (int) (h * 0.62), w / 2, (int) (h * 0.22), 18);
                            SystemClock.sleep(700);
                            tiles = collectPickerThumbnailRects(dev);
                            addBarTop = h - 72;
                            for (UiObject2 barNode : dev.findObjects(addBarSel)) {
                                try {
                                    Rect bb = barNode.getVisibleBounds();
                                    if (bb.top > h / 2 && bb.top < addBarTop) addBarTop = bb.top;
                                } catch (StaleObjectException e) {
                                    // Ignore transient animation state.
                                }
                            }
                            if (tiles.size() >= 3 && tiles.get(tiles.size() - 1).centerY() < addBarTop - 20) {
                                break;
                            }
                        }
                        scrolledToBottom = true;
                        Log.i("DampyQA", "APLUS_PICKER scrolledToBottom visibleTiles=" + tiles.size()
                                + " addBarTop=" + addBarTop + " bounds=" + tiles);
                        idx = tiles.size() - (12 - slot);
                        assertTrue("Expected bottom-row PhotoPicker thumbnails after scroll (idx=" + idx
                                + ", size=" + tiles.size() + ", ui=" + dumpPickerHierarchy(dev) + ")",
                                idx >= 0 && idx < tiles.size());
                        r = tiles.get(idx);
                    }
                }
                dev.click(r.centerX(), r.centerY());
                int expectedSelected = step + 1;
                assertTrue("PhotoPicker did not register selection count " + expectedSelected
                        + " after tapping slot " + slot + " (idx=" + idx + ") " + r
                        + " (ui=" + dumpPickerHierarchy(dev) + ")",
                        waitForPhotoPickerCount(dev, expectedSelected, 6_000));
            }
            assertTrue("PhotoPicker Add (12) button not found (ui=" + dumpPickerHierarchy(dev) + ")",
                    tapFresh(dev, 8_000,
                            By.res(Pattern.compile(".*:id/(button_add|action_done|button_select|button1)")),
                            By.text(Pattern.compile("^(add|done|select|open)\\s*\\(12\\)$", Pattern.CASE_INSENSITIVE))));
        }

        assertTrue("System picker did not close after selecting 12 A+ images (pkg="
                + dev.getCurrentPackageName() + ", ui=" + dumpPickerHierarchy(dev) + ")",
                dev.wait(Until.gone(By.pkg(UPLOAD_PICKER)), 20_000));
        assertTrue("App did not return to foreground after selecting 12 A+ images (pkg="
                + dev.getCurrentPackageName() + ")",
                dev.wait(Until.hasObject(By.pkg("com.dampy.history")), 15_000));
        dev.waitForIdle();

        long decodeDeadline = SystemClock.elapsedRealtime() + 60_000;
        while (!"true".equals(eval(screen, "pubPendingDraftImages===0 && pubAplusAssets.length===12"))) {
            if (SystemClock.elapsedRealtime() >= decodeDeadline) {
                String diag = eval(screen, "JSON.stringify({pending:pubPendingDraftImages,count:pubAplusAssets.length,names:pubAplusAssets.map(a=>a.name),toast:document.getElementById('toast')?.textContent||''})");
                throw new AssertionError("Timed out waiting for 12 picked A+ images to decode: " + diag);
            }
            SystemClock.sleep(300);
        }

        eval(screen, """
            (() => {
              window.__aplusPickerResult='pending';
              (async()=>{
                const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(b=>b.toString(16).padStart(2,'0')).join('');
                const aplusAck=document.getElementById('pubAplusReviewed');
                const storyAck=document.getElementById('pubStoryReady');
                const hashes=[];
                for(const asset of pubAplusAssets){
                  hashes.push(await digest(dataUriToBytes(asset.data)));
                }
                const names=pubAplusAssets.map(a=>a.name);
                const result={
                  count: pubAplusAssets.length,
                  names,
                  hashes,
                  domCount: document.querySelectorAll('#pubAplusList [data-remove-aplus]').length,
                  aplusReviewCleared: !aplusAck.checked,
                  storyReadyCleared: !storyAck.checked && !storyAck.dataset.title
                };
                localStorage.setItem('dampyAplusPickerExpect', JSON.stringify({names, hashes}));
                window.__aplusPickerResult=JSON.stringify(result);
              })().catch(e=>{window.__aplusPickerResult='error: '+e.message;});
              return true;
            })()
            """);
        waitForJs(screen, "window.__aplusPickerResult && window.__aplusPickerResult!=='pending'");
        String raw = eval(screen, "window.__aplusPickerResult");
        assertTrue("A+ picker verification script failed: " + raw, raw != null && !raw.startsWith("\"error:"));
        org.json.JSONObject res = new org.json.JSONObject(raw.replaceAll("^\"|\"$", "").replace("\\\"", "\""));
        assertEquals("Expected 12 imported A+ images", 12, res.getInt("count"));
        assertEquals("Expected 12 rendered A+ cards", 12, res.getInt("domCount"));
        assertTrue("Selecting 12 A+ images did not clear pubAplusReviewed: " + res, res.getBoolean("aplusReviewCleared"));
        assertTrue("Selecting 12 A+ images did not clear pubStoryReady: " + res, res.getBoolean("storyReadyCleared"));

        org.json.JSONArray hashArr = res.getJSONArray("hashes");
        org.json.JSONArray nameArr = res.getJSONArray("names");
        List<String> actualHashes = new ArrayList<>();
        List<Integer> actualFixtureOrder = new ArrayList<>();
        List<String> actualNames = new ArrayList<>();
        for (int i = 0; i < hashArr.length(); i++) {
            String h = hashArr.getString(i);
            actualHashes.add(h);
            actualNames.add(nameArr.getString(i));
            Integer idx = hashToFixtureIndex.get(h);
            assertNotNull("Unexpected image SHA-256 at slot " + i + ": " + h + " (name=" + nameArr.getString(i) + ")", idx);
            actualFixtureOrder.add(idx);
        }
        assertEquals("Picked A+ images must be 12 unique hashes (duplicates found): " + actualHashes,
                12, new HashSet<>(actualHashes).size());
        assertEquals("Picked A+ image set did not match the 12 pushed MediaStore fixtures",
                expectedHashSet, new HashSet<>(actualHashes));
        Log.i("DampyQA", "APLUS_PICKER pickerPkg=" + pickerPkg
                + " actualNames=" + actualNames
                + " tapFixtureOrder=" + expectedFixtureOrder
                + " deliveredFixtureOrder=" + actualFixtureOrder);
        if (pickerPkg != null && pickerPkg.endsWith(".documentsui")) {
            assertEquals("DocumentsUI A+ image order did not match deliberate non-monotonic selection order",
                    expectedFixtureOrder, actualFixtureOrder);
        } else if (!expectedFixtureOrder.equals(actualFixtureOrder)) {
            // Android 14 PhotoPicker (ACTION_GET_CONTENT without API 35+/SDK-ext-12+
            // MediaStore.EXTRA_PICK_IMAGES_IN_ORDER) does not guarantee tap order in ClipData.
            // We still verify exact set equality of all 12 unique hashes above and exact
            // delivered-order preservation across IndexedDB autosave and cold restart below.
            Log.i("DampyQA", "NOTICE: System PhotoPicker (" + pickerPkg
                    + ") returned ClipData in platform order " + actualFixtureOrder
                    + " instead of tap order " + expectedFixtureOrder + ".");
        }

        // Verify PhotoPicker delivery order without assuming tap order was preserved, then
        // exercise the accessible Move up / Move down controls and numbered preview strip.
        eval(screen, """
            (() => {
              window.__aplusReorderResult='pending';
              (async()=>{
                const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(b=>b.toString(16).padStart(2,'0')).join('');
                const aplusAck=document.getElementById('pubAplusReviewed');
                const storyAck=document.getElementById('pubStoryReady');
                const live=document.getElementById('pubAplusAnnounce');
                if(!live) throw Error('Missing #pubAplusAnnounce live region');
                const firstUp=document.querySelector('#pubAplusList [data-move-aplus-up="0"]');
                const lastDown=document.querySelector('#pubAplusList [data-move-aplus-down="11"]');
                if(!firstUp||!firstUp.disabled) throw Error('First A+ card Move up button must be disabled');
                if(!lastDown||!lastDown.disabled) throw Error('Last A+ card Move down button must be disabled');
                const initialChips=document.querySelectorAll('#pubAplusOrderPreview [data-preview-order]');
                if(initialChips.length!==12) throw Error('Expected 12 numbered preview chips before reorder, got '+initialChips.length);

                const deliveredHashes=[];
                for(const asset of pubAplusAssets){
                  deliveredHashes.push(await digest(dataUriToBytes(asset.data)));
                }
                const deliveredNames=pubAplusAssets.map(a=>a.name);

                // Check deliberate accessible Move up / Move down controls clear review flags & retain focus.
                const verifyMove=(selector,expectIdx,expectName)=>{
                  aplusAck.checked=true;
                  storyAck.checked=true;
                  storyAck.dataset.title=String(state.pkg.title||'').trim();
                  const btn=document.querySelector(selector);
                  if(!btn||btn.disabled) throw Error('Reorder button missing or disabled: '+selector);
                  btn.click();
                  if(!pubDirty) throw Error('Reordering did not set pubDirty=true');
                  if(aplusAck.checked||storyAck.checked||storyAck.dataset.title) throw Error('Reordering did not clear review checks');
                  const expectMsg='Moved '+expectName+' to position '+(expectIdx+1)+' of 12.';
                  if(live.textContent!==expectMsg) throw Error('Live announcement mismatch: '+live.textContent+' != '+expectMsg);
                  const focused=document.activeElement;
                  const card=focused&&focused.closest&&focused.closest('[data-aplus-card]');
                  if(!card||card.dataset.aplusCard!==String(expectIdx)) throw Error('Focus lost after reorder for slot '+expectIdx);
                };

                const moveUp11Name=pubAplusAssets[11].name;
                verifyMove('#pubAplusList [data-move-aplus-up="11"]', 10, moveUp11Name);
                verifyMove('#pubAplusList [data-move-aplus-up="10"]', 9, moveUp11Name);
                const moveDown0Name=pubAplusAssets[0].name;
                verifyMove('#pubAplusList [data-move-aplus-down="0"]', 1, moveDown0Name);
                verifyMove('#pubAplusList [data-move-aplus-down="1"]', 2, moveDown0Name);
                const moveUp5Name=pubAplusAssets[5].name;
                verifyMove('#pubAplusList [data-move-aplus-up="5"]', 4, moveUp5Name);

                // Verify preview strip, numbered badges, and ARIA labels reflect chosen order.
                const chips=Array.from(document.querySelectorAll('#pubAplusOrderPreview [data-preview-order]'));
                const cards=Array.from(document.querySelectorAll('#pubAplusList [data-aplus-card]'));
                if(chips.length!==12||cards.length!==12) throw Error('Expected 12 preview chips and cards after reorder');
                for(let i=0;i<12;i++){
                  if(chips[i].dataset.previewOrder!==String(i+1)) throw Error('Preview order mismatch at '+i);
                  if(chips[i].dataset.previewName!==pubAplusAssets[i].name) throw Error('Preview name mismatch at '+i);
                  if(cards[i].dataset.aplusOrder!==String(i+1)) throw Error('Card order badge mismatch at '+i);
                  const upBtn=cards[i].querySelector('[data-move-aplus-up]');
                  const downBtn=cards[i].querySelector('[data-move-aplus-down]');
                  if(Boolean(upBtn.disabled)!==(i===0)) throw Error('Unexpected Move up disabled state at '+i);
                  if(Boolean(downBtn.disabled)!==(i===11)) throw Error('Unexpected Move down disabled state at '+i);
                  if(!upBtn.getAttribute('aria-label')?.includes('position '+(i+1))) throw Error('Missing Move up aria-label at '+i);
                  if(!downBtn.getAttribute('aria-label')?.includes('position '+(i+1))) throw Error('Missing Move down aria-label at '+i);
                }

                const chosenHashes=[];
                for(const asset of pubAplusAssets){
                  chosenHashes.push(await digest(dataUriToBytes(asset.data)));
                }
                const chosenNames=pubAplusAssets.map(a=>a.name);
                if(JSON.stringify(chosenHashes)===JSON.stringify(deliveredHashes)) throw Error('Chosen order matches delivered order');
                // Jump button smoke check: clicking chip #4 focuses card index 3.
                chips[3].click();
                const jumpedCard=document.activeElement&&document.activeElement.closest&&document.activeElement.closest('[data-aplus-card]');
                if(!jumpedCard||jumpedCard.dataset.aplusCard!=='3') throw Error('Preview chip #4 did not move focus to card #4');

                const result={
                  deliveredNames,
                  deliveredHashes,
                  chosenNames,
                  chosenHashes,
                  aplusReviewCleared: !aplusAck.checked,
                  storyReadyCleared: !storyAck.checked && !storyAck.dataset.title,
                  announcement: live.textContent
                };
                localStorage.setItem('dampyAplusPickerExpect', JSON.stringify({
                  names: chosenNames,
                  hashes: chosenHashes,
                  deliveredHashes
                }));
                window.__aplusReorderResult=JSON.stringify(result);
              })().catch(e=>{window.__aplusReorderResult='error: '+e.message;});
              return true;
            })()
            """);
        waitForJs(screen, "window.__aplusReorderResult && window.__aplusReorderResult!=='pending'");
        String reorderRaw = eval(screen, "window.__aplusReorderResult");
        assertTrue("A+ reorder verification failed: " + reorderRaw, reorderRaw != null && !reorderRaw.startsWith("\"error:"));
        org.json.JSONObject rres = new org.json.JSONObject(reorderRaw.replaceAll("^\"|\"$", "").replace("\\\"", "\""));
        assertTrue("Reordering did not clear pubAplusReviewed: " + rres, rres.getBoolean("aplusReviewCleared"));
        assertTrue("Reordering did not clear pubStoryReady: " + rres, rres.getBoolean("storyReadyCleared"));
        org.json.JSONArray chosenHashArr = rres.getJSONArray("chosenHashes");
        org.json.JSONArray chosenNameArr = rres.getJSONArray("chosenNames");
        List<String> chosenHashes = new ArrayList<>();
        List<String> chosenNames = new ArrayList<>();
        List<Integer> chosenFixtureOrder = new ArrayList<>();
        for (int i = 0; i < chosenHashArr.length(); i++) {
            String h = chosenHashArr.getString(i);
            chosenHashes.add(h);
            chosenNames.add(chosenNameArr.getString(i));
            Integer idx = hashToFixtureIndex.get(h);
            assertNotNull("Unexpected reordered SHA-256 at slot " + i + ": " + h, idx);
            chosenFixtureOrder.add(idx);
        }
        assertEquals("Reordered A+ images must retain 12 unique hashes", 12, new HashSet<>(chosenHashes).size());
        assertEquals("Reordered A+ image set mismatch", expectedHashSet, new HashSet<>(chosenHashes));
        assertTrue("Chosen order must differ from PhotoPicker delivered order",
                !chosenFixtureOrder.equals(actualFixtureOrder));
        Log.i("DampyQA", "APLUS_REORDER deliveredFixtureOrder=" + actualFixtureOrder
                + " chosenFixtureOrder=" + chosenFixtureOrder
                + " chosenNames=" + chosenNames);

        // Verify autosave commits all 12 distinct blobs in the exact CHOSEN post-reorder order and clears pubDirty.
        eval(screen, """
            (() => {
              window.__aplusPickerPersisted='pending';
              (async()=>{
                const digest=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))).map(b=>b.toString(16).padStart(2,'0')).join('');
                const expect=JSON.parse(window.__aplusReorderResult).chosenHashes;
                for(let i=0;i<100;i++){
                  const saved=await pubDraftRequest('readonly');
                  const assets=saved?.aplusAssets||[];
                  if(assets.length===12){
                    const savedHashes=[];
                    for(const item of assets){
                      savedHashes.push(item?.blob ? await digest(item.blob) : '');
                    }
                    if(JSON.stringify(savedHashes)===JSON.stringify(expect)){
                      await pubDraftWrite;
                      if(!pubDirty){window.__aplusPickerPersisted='ok';return;}
                    }
                  }
                  await new Promise(resolve=>setTimeout(resolve,250));
                }
                throw Error('12 reordered A+ images not autosaved cleanly in chosen order');
              })().catch(e=>{window.__aplusPickerPersisted='error: '+e.message;});
              return true;
            })()
            """);
        waitForJs(screen, "window.__aplusPickerPersisted && window.__aplusPickerPersisted!=='pending'");
        assertEquals("12 reordered A+ images did not autosave cleanly in chosen order", "\"ok\"",
                eval(screen, "window.__aplusPickerPersisted"));

        dev.pressBack();
        assertTrue("Back did not return cleanly to library after 12-image A+ reorder autosave",
                dev.wait(Until.hasObject(By.text("Studio")), 15_000));
        dev.pressHome();
        dev.waitForIdle();
        SystemClock.sleep(5_500);
        Log.i("DampyQA", "PASS: Real system picker (" + pickerPkg
                + ") selected 12 distinct A+ images (deliveredOrder=" + actualFixtureOrder
                + "), reordered via Move up/down to chosenOrder=" + chosenFixtureOrder
                + ", cleared review checks, autosaved chosen order offline, and exited cleanly.");
    }

    private static void checkAplusPickerReopen(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        String hashesArg = InstrumentationRegistry.getArguments().getString("dampyAplusSha256s", "");
        String[] fixtureHashes = hashesArg.split(",");
        assertEquals("Expected 12 distinct fixture hashes in aplus-picker-reopen", 12, fixtureHashes.length);
        Set<String> expectedHashSet = new HashSet<>(Arrays.asList(fixtureHashes));
        assertEquals("Expected 12 distinct fixture hashes in aplus-picker-reopen", 12, expectedHashSet.size());
        Map<String, Integer> hashToFixtureIndex = new HashMap<>();
        for (int i = 0; i < fixtureHashes.length; i++) {
            hashToFixtureIndex.put(fixtureHashes[i], i);
        }

        assertTrue(tapFresh(dev, 20_000, By.text("Studio")));
        awaitEditor(screen);
        eval(screen, "document.querySelector('[data-tab=\"production\"]').click(); true");
        eval(screen, """
            (() => {
              window.__aplusPickerReopen='pending';
              (async()=>{
                const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(b=>b.toString(16).padStart(2,'0')).join('');
                const expectRaw=localStorage.getItem('dampyAplusPickerExpect');
                if(!expectRaw) throw Error('Missing dampyAplusPickerExpect in localStorage');
                const expect=JSON.parse(expectRaw);
                if(pubDirty) throw Error('Expected clean state (pubDirty=false) on reopen');
                if(pubAplusAssets.length!==12) throw Error('Expected 12 A+ assets on reopen, got '+pubAplusAssets.length);
                if(document.querySelectorAll('#pubAplusList [data-remove-aplus]').length!==12) throw Error('Expected 12 A+ DOM cards on reopen');
                const chips=Array.from(document.querySelectorAll('#pubAplusOrderPreview [data-preview-order]'));
                if(chips.length!==12) throw Error('Expected 12 numbered preview chips on reopen, got '+chips.length);
                for(let i=0;i<12;i++){
                  if(chips[i].dataset.previewOrder!==String(i+1)||chips[i].dataset.previewName!==expect.names[i]){
                    throw Error('Numbered preview order mismatch on reopen at '+i);
                  }
                }
                const names=pubAplusAssets.map(a=>a.name);
                if(JSON.stringify(names)!==JSON.stringify(expect.names)) throw Error('A+ names order mismatch on reopen: '+JSON.stringify(names));
                const hashes=[];
                for(const asset of pubAplusAssets){
                  hashes.push(await digest(dataUriToBytes(asset.data)));
                }
                if(JSON.stringify(hashes)!==JSON.stringify(expect.hashes)) throw Error('A+ chosen SHA order mismatch on reopen');
                if(expect.deliveredHashes&&JSON.stringify(hashes)===JSON.stringify(expect.deliveredHashes)){
                  throw Error('Reopened order reverted to PhotoPicker delivered order instead of chosen order');
                }
                const saved=await pubDraftRequest('readonly');
                const idbAssets=saved?.aplusAssets||[];
                if(idbAssets.length!==12) throw Error('Expected 12 A+ blobs in IndexedDB on reopen, got '+idbAssets.length);
                const idbHashes=[];
                for(const item of idbAssets){
                  idbHashes.push(await digest(new Uint8Array(await item.blob.arrayBuffer())));
                }
                if(JSON.stringify(idbHashes)!==JSON.stringify(expect.hashes)) throw Error('IndexedDB A+ chosen SHA order mismatch on reopen');
                window.__aplusPickerReopen=JSON.stringify({ok:true,hashes,names});
              })().catch(e=>{window.__aplusPickerReopen='error: '+e.message;});
              return true;
            })()
            """);
        waitForJs(screen, "window.__aplusPickerReopen && window.__aplusPickerReopen!=='pending'");
        String raw = eval(screen, "window.__aplusPickerReopen");
        assertTrue("12-image reordered A+ reopen persistence failed: " + raw, raw != null && !raw.startsWith("\"error:"));
        org.json.JSONObject res = new org.json.JSONObject(raw.replaceAll("^\"|\"$", "").replace("\\\"", "\""));
        assertTrue("Expected ok=true on aplus-picker-reopen", res.getBoolean("ok"));
        org.json.JSONArray hashArr = res.getJSONArray("hashes");
        Set<String> actualSet = new HashSet<>();
        List<Integer> chosenFixtureOrder = new ArrayList<>();
        for (int i = 0; i < hashArr.length(); i++) {
            String h = hashArr.getString(i);
            actualSet.add(h);
            Integer idx = hashToFixtureIndex.get(h);
            assertNotNull("Unknown fixture hash on reopen slot " + i + ": " + h, idx);
            chosenFixtureOrder.add(idx);
        }
        assertEquals("Reopened A+ images did not match the 12 pushed fixtures", expectedHashSet, actualSet);
        Log.i("DampyQA", "PASS: Cold reopen verified chosen 12-image A+ order persisted cleanly: " + chosenFixtureOrder);

        // Export a real complete paperback-only review ZIP using the cold-reopened 12 reordered real-picker A+ images.
        // Do NOT overwrite the saved IndexedDB draft so subsequent phases stay isolated.
        String fixtureIndexJson = new org.json.JSONArray(chosenFixtureOrder).toString();
        assertEquals("\"started\"", eval(screen,
                "(() => {"
                + "window.__dampyReorderedExport='preparing';"
                + "(async()=>{"
                + "const chosenOrder=" + fixtureIndexJson + ";"
                + "state.pkg.title='Dampy Reordered A+ QA'; state.pkg.author='Test fixture';"
                + "document.getElementById('pubEditionScope').value='paperback_only';"
                + "document.getElementById('pubPlateTarget').value='60';"
                + "document.getElementById('pubPageCount').value='128';"
                + "document.getElementById('pubInteriorType').value='premium';"
                + "document.getElementById('pubAplusCopy').value='Reordered 12-image A+ export verification.';"
                + "document.getElementById('pubPlateProvenance').value='Synthetic format fixture only.';"
                + "const coverCan=document.createElement('canvas');coverCan.width=1600;coverCan.height=2560;"
                + "const coverCtx=coverCan.getContext('2d');coverCtx.fillStyle='#304458';coverCtx.fillRect(0,0,1600,2560);"
                + "pubCoverDataUrl=coverCan.toDataURL('image/jpeg',.92);"
                + "pubAplusAssets.forEach((a,i)=>{a.layout='three';a.module=String(1+Math.floor(i/3));a.alt='Reordered A+ slot '+(i+1)+' fixture '+chosenOrder[i];});"
                + "pubRenderAplus();"
                + "const plate=document.createElement('canvas');plate.width=1500;plate.height=1000;"
                + "const ink=plate.getContext('2d');ink.fillStyle='#d8c9a6';ink.fillRect(0,0,1500,1000);ink.fillStyle='#2f3d46';ink.fillRect(120,110,750,550);"
                + "const source=plate.toDataURL('image/jpeg',.90);"
                + "pubPlateAssets.splice(0,pubPlateAssets.length,...Array.from({length:60},(_,i)=>({name:'reorder-qa-'+i+'.jpg',data:source,width:1500,height:1000,type:'image/jpeg',caption:'Reorder test plate '+(i+1),origin:'original',credit:'Synthetic format test only'})));"
                + "document.getElementById('pubPrintRights').checked=true;"
                + "document.getElementById('pubIllustratedEpub').checked=true;"
                + "document.getElementById('pubAplusReviewed').checked=true;"
                + "const p=pubReadInputs(),interior=await DampyProductionPDF.build(pubCheckedPrintConfig(p,true)),pages=Math.ceil(interior.pageCount/2)*2;"
                + "const pbPdf=await PDFLib.PDFDocument.create();pbPdf.addPage([(12.25+pubSpineWidth({...p,pages}))*72,9.25*72]);"
                + "const dt=new DataTransfer();dt.items.add(new File([await pbPdf.save()],'fixture-pb.pdf',{type:'application/pdf'}));"
                + "document.getElementById('pubPaperbackCoverPdf').files=dt.files;"
                + "document.getElementById('pubWrapReviewed').checked=true;"
                + "const storyAck=document.getElementById('pubStoryReady');storyAck.checked=true;storyAck.dataset.title=String(state.pkg.title||'').trim();"
                + "localStorage.removeItem('dampyAplusPickerExpect');"
                + "window.__dampyReorderedExport='ready';"
                + "})().catch(e=>{window.__dampyReorderedExport='error: '+e.message;});"
                + "return 'started';})()"));
        long prepUntil = SystemClock.elapsedRealtime() + 240_000;
        String expState;
        do {
            expState = eval(screen, "window.__dampyReorderedExport");
            if (!"\"preparing\"".equals(expState)) break;
            SystemClock.sleep(1_000);
        } while (SystemClock.elapsedRealtime() < prepUntil);
        assertEquals("Reordered A+ export fixture did not prepare", "\"ready\"", expState);
        eval(screen, "document.getElementById('pubExportReviewBundle').click(); true");
        saveInDownloads(dev, "reordered 12-image A+ review ZIP", "dampy-aplus-reordered-kdp-review.zip");
        waitForPersistedExports(1);
        dev.pressHome();
        dev.waitForIdle();
        SystemClock.sleep(1_200);
        Log.i("DampyQA", "APLUS_REORDER_EXPORTED chosenFixtureOrder=" + chosenFixtureOrder);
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

    private static final String AUTOSAVE_MARKER = "Typed and left unsaved before the app went to the background.";

    /** D1: text typed without pressing Save survives the app being backgrounded and killed. */
    private static void checkAutosave(ActivityScenario<MainActivity> screen, UiDevice dev,
                                      boolean reopen) throws Exception {
        assertTrue(tapFresh(dev,20_000,By.text("Studio")));
        awaitEditor(screen);
        if (reopen) {
            assertEquals("Unsaved typing was lost after the app was backgrounded and stopped","true",eval(screen,
                    "document.getElementById('pubManuscript').value.endsWith("+jsString(AUTOSAVE_MARKER)+")"));
            return;
        }
        assertEquals("true",eval(screen,"(() => {"
                +"const input=document.getElementById('pubManuscript');"
                +"input.value=input.value+'\\n\\n'+"+jsString(AUTOSAVE_MARKER)+";"
                +"input.dispatchEvent(new Event('input',{bubbles:true}));return true;})()"));
        // Leave before the 2-second autosave timer can run, so only the onPause save can keep the text.
        dev.pressHome();
        SystemClock.sleep(1_200);
    }

    /** V2: when storage is full, the editor says plan changes are not being saved. */
    private static void checkStorageFullWarning(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        assertTrue(tapFresh(dev,20_000,By.text("Studio")));
        awaitEditor(screen);
        String result=eval(screen,"(() => {"
                +"const key='dampy_pub_inputs', keep=localStorage.getItem(key);"
                +"let lo=0,hi=12000000;"
                +"while(lo<hi){const mid=Math.ceil((lo+hi)/2);try{localStorage.setItem(key,'x'.repeat(mid));lo=mid;}catch(e){hi=mid-1;}}"
                +"localStorage.setItem(key,'x'.repeat(lo));"
                +"const title=state.pkg.title;state.pkg.title='A title that cannot be stored';saveState();"
                +"const lost=!(localStorage.getItem('dampy_kdp_studio_v1')||'').includes('A title that cannot be stored');"
                +"const shown=!!document.getElementById('stateSaveWarning');"
                +"if(keep==null)localStorage.removeItem(key);else localStorage.setItem(key,keep);"
                +"state.pkg.title=title;saveState();"
                +"const cleared=!document.getElementById('stateSaveWarning');"
                +"return 'quota='+lo+' lost='+lost+' shown='+shown+' cleared='+cleared;})()");
        android.util.Log.i("DampyWeb","DAMPY_QA storage-full "+result);
        assertTrue("Storage was not filled: "+result,result.contains("lost=true"));
        assertTrue("A lost plan change showed no warning: "+result,result.contains("shown=true"));
        assertTrue("The warning stayed after the save worked again: "+result,result.contains("cleared=true"));
    }

    /** D3: a damaged saved edition must not lock the library. */
    private static void checkDamagedSavedEdition(UiDevice dev, boolean check) throws Exception {
        android.content.Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        java.io.File saved=new java.io.File(app.getNoBackupFilesDir(),"last-review.zip");
        java.io.File aside=new java.io.File(app.getNoBackupFilesDir(),"last-review.unreadable.zip");
        if (!check) {
            assertTrue("Expected a saved edition from the earlier phases",saved.isFile());
            // Simulate a save cut short: the first half of the archive, which no longer opens as a ZIP.
            java.io.ByteArrayOutputStream copy=new java.io.ByteArrayOutputStream();
            try (java.io.FileInputStream in=new java.io.FileInputStream(saved)) {
                byte[] buf=new byte[64*1024];
                for(int n;(n=in.read(buf))!=-1;)copy.write(buf,0,n);
            }
            byte[] whole=copy.toByteArray();
            try (java.io.FileOutputStream out=new java.io.FileOutputStream(saved)) {
                out.write(whole,0,whole.length/2);
                out.getFD().sync();
            }
            return;
        }
        assertTrue("A damaged saved edition locked the library instead of showing the sample",
                dev.wait(Until.hasObject(By.text("The Test Harbour")),30_000));
        assertTrue("The damaged edition was not kept aside",aside.isFile());
        assertTrue("The damaged edition was left in place",!saved.exists());
        assertTrue("Studio must still open",tapFresh(dev,10_000,By.text("Studio")));
    }

    /** Runs in the previous release (versionCode 4): saves a draft the way that version does. */
    private static void seedOlderVersionDraft(ActivityScenario<MainActivity> screen) throws Exception {
        long deadline=SystemClock.elapsedRealtime()+60_000;
        while (!"true".equals(eval(screen,"typeof pubSaveLocal==='function' && !!document.getElementById('pubManuscript')"))) {
            assertTrue("The older version's editor did not load",SystemClock.elapsedRealtime()<deadline);
            SystemClock.sleep(500);
        }
        assertEquals("true",eval(screen,"(() => {"
                +"const c=document.createElement('canvas');c.width=64;c.height=96;const x=c.getContext('2d');"
                +"x.fillStyle='#21435a';x.fillRect(0,0,64,96);x.fillStyle='#e9c46a';x.fillRect(8,8,20,30);"
                +"const cover=c.toDataURL('image/png');x.fillStyle='#9b2226';x.fillRect(30,40,20,20);"
                +"const art=c.toDataURL('image/png');"
                +"const set=(id,v)=>{document.getElementById(id).value=v;};"
                +"set('pubManuscript','Chapter 1: Written in version 4\\n\\nThis draft was saved before the update.');"
                +"set('pubReferences','1 | Upgrade fixture reference | https://example.org/upgrade');"
                +"set('pubStoryDescription','Upgrade fixture description.');"
                +"set('pubAplusCopy','Upgrade fixture A+ copy.');"
                +"set('pubPlateTarget','24');set('pubHcWidth','13.500');set('pubHcHeight','10.250');"
                +"pubCoverDataUrl=cover;pubAplusAssets=[{name:'upgrade-art.png',data:art,layout:'three',module:'2',alt:'Upgrade fixture art'}];"
                +"pubSaveLocal();"
                +"localStorage.setItem('dampyUpgradeExpect',JSON.stringify({cover,art}));"
                +"return JSON.parse(localStorage.getItem('dampy_pub_inputs')).manuscript.includes('version 4');})()"));
        // localStorage reaches the disk a moment after setItem returns. The shell script kills the
        // process next, so wait until both values are in WebView's storage files on disk; otherwise
        // the check after the update would test a kill during the write, not the update.
        File webview=new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getDataDir(),"app_webview");
        long written=SystemClock.elapsedRealtime()+20_000;
        while (!(onDisk(webview,"saved before the update") && onDisk(webview,"dampyUpgradeExpect"))) {
            assertTrue("The older version's saved draft did not reach the disk within 20 s",
                    SystemClock.elapsedRealtime()<written);
            SystemClock.sleep(250);
        }
    }

    /** True when a file under dir holds text as Latin-1 or UTF-16LE bytes (Chromium stores both). */
    private static boolean onDisk(File dir,String text) throws Exception {
        File[] files=dir.listFiles();
        if (files==null) return false;
        byte[] latin=text.getBytes(StandardCharsets.ISO_8859_1), wide=text.getBytes(StandardCharsets.UTF_16LE);
        for (File f:files) {
            if (f.isDirectory()) { if (onDisk(f,text)) return true; continue; }
            if (f.length()>64L*1024*1024) continue;
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            try (InputStream in=new FileInputStream(f)) {
                byte[] buf=new byte[65536]; int n;
                while ((n=in.read(buf))>0) out.write(buf,0,n);
            } catch (java.io.IOException ignored) { continue; }
            byte[] data=out.toByteArray();
            if (contains(data,latin)||contains(data,wide)) return true;
        }
        return false;
    }

    private static boolean contains(byte[] data,byte[] needle) {
        outer:
        for (int i=0;i+needle.length<=data.length;i++) {
            for (int j=0;j<needle.length;j++) if (data[i+j]!=needle[j]) continue outer;
            return true;
        }
        return false;
    }

    /** Runs in this version after adb install -r: the older version's draft must open intact. */
    private static void checkUpgradedDraft(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        assertTrue("Expected the library after the update",tapFresh(dev,30_000,By.text("Studio")));
        awaitEditor(screen);
        String verdict=eval(screen,"(() => {"
                +"const e=JSON.parse(localStorage.getItem('dampyUpgradeExpect')||'{}'),v=id=>document.getElementById(id).value,bad=[];"
                +"if(!v('pubManuscript').includes('This draft was saved before the update.'))bad.push('manuscript');"
                +"if(!v('pubReferences').includes('https://example.org/upgrade'))bad.push('references');"
                +"if(v('pubStoryDescription')!=='Upgrade fixture description.')bad.push('description');"
                +"if(v('pubAplusCopy')!=='Upgrade fixture A+ copy.')bad.push('A+ copy');"
                +"if(v('pubPlateTarget')!=='24')bad.push('plate target');"
                +"if(v('pubHcWidth')!=='13.500'||v('pubHcHeight')!=='10.250')bad.push('hardcover size');"
                +"if(!e.cover||pubCoverDataUrl!==e.cover)bad.push('cover image');"
                +"const a=pubAplusAssets[0]||{};"
                +"if(pubAplusAssets.length!==1||a.data!==e.art||a.name!=='upgrade-art.png'||a.alt!=='Upgrade fixture art'||a.module!=='2')bad.push('A+ image');"
                +"return bad.length?'lost: '+bad.join(', '):'ok';})()");
        assertEquals("Draft from the older version after update","\"ok\"",verdict);
        // The first save in this version must move the draft into the new storage.
        eval(screen,"document.getElementById('pubSaveInputs').click(); true");
        waitForJs(screen,"document.getElementById('toast').textContent==='Publishing inputs saved on this device.'");
        eval(screen,"window.__upgradeQa='checking';pubDraftRequest('readonly').then(d=>{window.__upgradeQa=d&&d.manuscript.includes('saved before the update')&&d.cover?'stored':'missing';},e=>{window.__upgradeQa='error: '+e.message;});true");
        waitForJs(screen,"window.__upgradeQa==='stored'");
    }

    // Invented content for the 1.1.0 export and restore check (no real book).
    private static final String V110_MANUSCRIPT = "Chapter 1: The Lantern Ferry\n\nThe ferry left at dawn & the river was \"quiet\" <for once>.\nA second line in the same paragraph.\n\n\u09A8\u09A6\u09C0\u09B0 \u09A7\u09BE\u09B0\u09C7\n\nChapter 2: Salt Roads\n\nTraders crossed the marsh at low tide.";
    private static final String V110_APLUS = "Module 1: The ferry route.";
    private static final String V110_ZIP = "dampy-v110-qa.zip", V110_SPEC = "dampy-v110-qa-spec.json";

    /** Runs in DAMPY 1.1.0 (versionCode 2): saves a draft and plan, then exports both files to Downloads. */
    private static void exportFromVersion110(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        long deadline=SystemClock.elapsedRealtime()+60_000;
        while (!"true".equals(eval(screen,"typeof pubGeneratePackage==='function' && typeof state==='object' && !!document.getElementById('pubManuscript')"))) {
            assertTrue("DAMPY 1.1.0's page did not load",SystemClock.elapsedRealtime()<deadline);
            SystemClock.sleep(500);
        }
        assertEquals("true",eval(screen,"(() => {"
                +"const c=document.createElement('canvas');c.width=40;c.height=40;const x=c.getContext('2d');"
                +"x.fillStyle='#1d3557';x.fillRect(0,0,40,40);const a=c.toDataURL('image/png');"
                +"x.fillStyle='#e63946';x.fillRect(10,10,20,20);const b=c.toDataURL('image/jpeg',0.9);"
                +"const set=(id,v)=>{document.getElementById(id).value=v;};"
                +"set('pubManuscript',"+org.json.JSONObject.quote(V110_MANUSCRIPT)+");set('pubAplusCopy',"+org.json.JSONObject.quote(V110_APLUS)+");"
                +"set('pubPageCount','180');set('pubPlateTarget','48');set('pubHcWidth','13.250');set('pubHcHeight','10.125');"
                +"pubAplusAssets=[{name:'ferry route.png',data:a},{name:'salt-map.jpg',data:b}];"
                +"state.pkg.title='The Lantern Ferry (QA)';state.pkg.chapters=[['The Lantern Ferry','Dawn crossing'],['Salt Roads','Marsh trade']];"
                +"saveState();pubSaveLocal();"
                +"localStorage.setItem('dampyV110Expect',JSON.stringify({a,b}));"
                +"document.getElementById('pubGenerateZip').click();return true;})()"));
        saveInDownloads(dev,"DAMPY 1.1.0 Complete KDP ZIP",V110_ZIP);
        eval(screen,"document.getElementById('downloadJsonBtn').click(); true");
        saveInDownloads(dev,"DAMPY 1.1.0 .JSON Spec",V110_SPEC);
        long written=SystemClock.elapsedRealtime()+30_000;
        while (!(downloadSize(V110_ZIP)>1000 && downloadSize(V110_SPEC)>100)) {
            assertTrue("DAMPY 1.1.0's exports did not appear in Downloads",SystemClock.elapsedRealtime()<written);
            SystemClock.sleep(500);
        }
        Log.i("DampyQA","DAMPY_QA v110-export zip="+downloadSize(V110_ZIP)+" spec="+downloadSize(V110_SPEC));
    }

    private static long downloadSize(String name) throws Exception {
        ParcelFileDescriptor fd=InstrumentationRegistry.getInstrumentation().getUiAutomation()
            .executeShellCommand("stat -c %s /sdcard/Download/"+name);
        try(BufferedReader in=new BufferedReader(new InputStreamReader(new ParcelFileDescriptor.AutoCloseInputStream(fd)))){
            String line=in.readLine();
            try { return line==null?-1:Long.parseLong(line.trim()); } catch(NumberFormatException e){ return -1; }
        }
    }

    /** Runs in this version after 1.1.0 was uninstalled: picks each exported file in Android's picker and restores it. */
    private static void restoreVersion110Exports(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        assertTrue(tapFresh(dev,30_000,By.text("Studio")));
        awaitEditor(screen);
        eval(screen,"document.querySelector('[data-tab=\"production\"]')?.click(); true");
        for (String file : new String[]{V110_ZIP, V110_SPEC}) {
            tapPageElement(screen,dev,"pubLegacyFiles");
            assertTrue("Android's picker did not open for "+file,dev.wait(Until.hasObject(By.pkg(DOCUMENTS)),20_000));
            BySelector roots=By.desc(Pattern.compile("show roots|open navigation drawer",Pattern.CASE_INSENSITIVE));
            if(!dev.hasObject(By.text(file)) && dev.hasObject(roots)){
                assertTrue("Could not open the Android storage locations",tapFresh(dev,5_000,roots));
                assertTrue("Could not select Downloads",tapFresh(dev,12_000,By.text("Downloads")));
            }
            assertTrue(file+" is not listed in Downloads",tapFresh(dev,20_000,By.text(file)));
            assertTrue("The picker did not close after choosing "+file,dev.wait(Until.gone(By.pkg(DOCUMENTS)),20_000));
            waitForJs(screen,"!document.getElementById('pubLegacyActions').classList.contains('hidden')");
            eval(screen,"document.getElementById('pubLegacyApply').click(); true");
            waitForJs(screen,"/Restored and saved/.test(document.getElementById('pubLegacySummary').textContent)");
        }
        String verdict=eval(screen,"(() => {"
                +"const e=JSON.parse(localStorage.getItem('dampyV110Expect')||'null'),v=id=>document.getElementById(id).value,bad=[];"
                +"if(v('pubManuscript')!=="+org.json.JSONObject.quote(V110_MANUSCRIPT)+")bad.push('manuscript');"
                +"if(v('pubAplusCopy')!=="+org.json.JSONObject.quote(V110_APLUS)+")bad.push('A+ copy');"
                +"if(v('pubPlateTarget')!=='48'||v('pubHcWidth')!=='13.250'||v('pubHcHeight')!=='10.125')bad.push('target or hardcover size');"
                +"if(pubAplusAssets.length!==2||pubAplusAssets[0].name!=='ferry_route.png'||pubAplusAssets[1].name!=='salt-map.jpg')bad.push('A+ images');"
                +"if(state.pkg.title!=='The Lantern Ferry (QA)'||state.pkg.chapters.length!==2)bad.push('plan');"
                +"if(e)bad.push('1.1.0 storage still present');"
                +"return bad.length?'lost: '+bad.join(', '):'ok';})()");
        assertEquals("DAMPY 1.1.0 work after restore","\"ok\"",verdict);
        eval(screen,"window.__v110='checking';pubDraftRequest('readonly').then(d=>{window.__v110=d&&d.manuscript==="+org.json.JSONObject.quote(V110_MANUSCRIPT)+"&&d.aplusAssets.length===2?'stored':'missing';},e=>{window.__v110='error: '+e.message;});true");
        waitForJs(screen,"window.__v110==='stored'");
    }

    /** Taps a page element with a real touch (file inputs need a user gesture), after scrolling it into view. */
    private static void tapPageElement(ActivityScenario<MainActivity> screen, UiDevice dev, String id) throws Exception {
        org.json.JSONObject obj=null;
        long until=SystemClock.elapsedRealtime()+8_000;
        do {
            String coords=eval(screen,"(() => {const el=document.getElementById('"+id+"');if(!el)return '';"
                    +"el.scrollIntoView({behavior:'instant',block:'center'});const r=el.getBoundingClientRect();"
                    +"const vw=window.innerWidth||1,vh=window.innerHeight||1,x=r.left+Math.min(r.width*0.15,48),y=r.top+r.height*0.5;"
                    +"const hit=document.elementFromPoint(x,y);"
                    +"return JSON.stringify({ok:r.width>0&&r.top>=0&&r.bottom<=vh&&!!hit&&(hit===el||el.contains(hit)),fx:x/vw,fy:y/vh});})()");
            if(coords!=null && coords.contains("fx")){
                obj=new org.json.JSONObject(coords.replaceAll("^\"|\"$","").replace("\\\"","\""));
                if(obj.optBoolean("ok"))break;
            }
            SystemClock.sleep(200);
        } while(SystemClock.elapsedRealtime()<until);
        assertNotNull("#"+id+" not found",obj);
        assertTrue("#"+id+" could not be tapped: "+obj,obj.optBoolean("ok"));
        final double fx=obj.getDouble("fx"), fy=obj.getDouble("fy");
        final int[] target=new int[2];
        screen.onActivity(activity -> {
            WebView web=findWeb(activity.getWindow().getDecorView());
            int[] loc=new int[2];
            web.getLocationOnScreen(loc);
            target[0]=loc[0]+(int)Math.round(fx*web.getWidth());
            target[1]=loc[1]+(int)Math.round(fy*web.getHeight());
        });
        SystemClock.sleep(300);
        dev.click(target[0],target[1]);
    }

    private static String jsString(String text) {
        return "'"+text.replace("\\","\\\\").replace("'","\\'")+"'";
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

    static boolean tapFresh(UiDevice dev,long timeout,BySelector... candidates){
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

    static void awaitEditor(ActivityScenario<MainActivity> screen) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 45_000;
        boolean ready = false;
        do {
            String answer = eval(screen, "Boolean(document.getElementById('pubManuscript')?.getClientRects().length && !document.getElementById('pubSaveInputs')?.disabled && document.getElementById('pubExportEpub') && window.DampyAndroid && window.DampyProductionPDF)");
            ready = "true".equals(answer);
            if (!ready) SystemClock.sleep(500);
        } while (!ready && SystemClock.elapsedRealtime() < deadline);
        assertTrue("Bundled production WebView did not become ready", ready);
    }

    static String eval(ActivityScenario<MainActivity> screen,String js) throws Exception {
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
