package com.dampy.history;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.annotation.TargetApi;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.SystemClock;
import android.util.Log;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;

/**
 * What the page gets after a file is picked. A real tap opens the picker and Android's own result goes through
 * MainActivity, but the picker's answer is set here, so that every kind of answer can be tried.
 * The system picker itself is checked in the upload-picker phase.
 */
@TargetApi(26)
final class PickedFilesCheck {
    private static final String CREDIT = "['authentic','Invented Person','CC BY-SA 4.0','https://example.org/invented-map']";
    private static final String FIELDS = "['pubCoverOrigin','pubCoverCreator','pubCoverLicence','pubCoverSource']";
    private static final String CREDIT_IS = FIELDS + ".every((id,i)=>document.getElementById(id).value===" + CREDIT + "[i])";
    private static final String TWELVE = "pubAplusAssets.length===12&&pubAplusAssets.every((a,i)=>a.name==='plate-'+String(i+1).padStart(2,'0')+'.jpg'&&a.data.startsWith('data:image/jpeg;base64,'))";

    private final ActivityScenario<MainActivity> screen;
    private final UiDevice dev;
    private int opened;
    private Instrumentation.ActivityResult answer;

    private PickedFilesCheck(ActivityScenario<MainActivity> screen, UiDevice dev) {
        this.screen = screen;
        this.dev = dev;
    }

    static void run(ActivityScenario<MainActivity> screen, UiDevice dev, boolean reopen) throws Exception {
        PickedFilesCheck check = new PickedFilesCheck(screen, dev);
        assertTrue(NativeExportTest.tapFresh(dev, 20_000, By.text("Studio")));
        NativeExportTest.awaitEditor(screen);
        if (reopen) { check.afterRestart(); return; }
        Instrumentation.ActivityMonitor picker = new Instrumentation.ActivityMonitor() {
            @Override public Instrumentation.ActivityResult onStartActivity(Intent intent) {
                if (!Intent.ACTION_GET_CONTENT.equals(intent.getAction())
                        && !Intent.ACTION_OPEN_DOCUMENT.equals(intent.getAction())) return null;
                check.opened++;
                return check.answer;
            }
        };
        Instrumentation tests = InstrumentationRegistry.getInstrumentation();
        tests.addMonitor(picker);
        try {
            check.all();
        } finally {
            tests.removeMonitor(picker);
        }
    }

    private void all() throws Exception {
        js("document.querySelector('[data-tab=\"production\"]').click();"
                + "pubAplusAssets.length=0;pubRenderAplus();pubCoverDataUrl='';"
                + "document.getElementById('pubManuscript').value='Chapter 1: One\\n\\nInvented text.';document.getElementById('pubReferences').value='';"
                + FIELDS + ".forEach(id=>{document.getElementById(id).value='';})");
        String cover = "pubPendingDraftImages===0&&pubCoverDataUrl.startsWith('data:image/jpeg;base64,')&&document.getElementById('pubCoverPreview').naturalWidth===";

        pick("pubCoverUpload", "jpg/240/first.jpg");
        await("the first cover, whose file still moves when it is picked", cover + "240");
        typeCredit();
        cancel("pubCoverUpload");
        SystemClock.sleep(1_000);
        await("the same cover and credit after cancelling", cover + "240&&" + CREDIT_IS);

        pick("pubCoverUpload", "jpg/320/second.jpg");
        await("the replaced cover without the old credit", cover + "320&&" + FIELDS + ".every(id=>document.getElementById(id).value==='')");
        typeCredit();
        pass("a cover was picked, cancelled and replaced while its file was still moving");

        for (String field : new String[]{"pubCoverUpload", "pubPlateUpload"}) {
            js("window.__plates=pubPlateAssets.length");
            pick(field, "svg-too-large/0/invented.svg");
            await("the refused SVG in " + field, "(document.getElementById('" + field + "-note')||{textContent:''}).textContent.includes('236 megapixels')&&pubPendingDraftImages===0&&pubPlateAssets.length===window.__plates");
        }
        await("the cover and credit after a refused SVG", cover + "320&&" + CREDIT_IS);
        pass("an oversized SVG was refused as a cover and as a plate, and the cover stayed");

        pick("pubCoverUpload", "unreadable/0/gone.jpg");
        await("the message for a file that can't be read", "/^Not added\\. .*Choose it again\\./.test((document.getElementById('pubCoverUpload-note')||{textContent:''}).textContent)");
        pick("pubCoverUpload", "jpg/320/second.jpg");
        await("the next pick after a failed one", cover + "320&&" + CREDIT_IS + "&&(document.getElementById('pubCoverUpload-note')||{textContent:''}).textContent===''");
        pass("a file that can't be read is reported, and the next pick works");

        Intent twelve = new Intent();
        ClipData clip = null;
        for (int i = 1; i <= 12; i++) {
            Uri uri = Uri.parse(TestPictures.ROOT + "jpg/" + (300 + i) + "/plate-" + (i < 10 ? "0" : "") + i + ".jpg");
            if (clip == null) clip = ClipData.newRawUri("A+", uri); else clip.addItem(new ClipData.Item(uri));
        }
        twelve.setClipData(clip);
        open("pubAplusUpload", new Instrumentation.ActivityResult(Activity.RESULT_OK, twelve));
        await("all 12 A+ pictures in the picked order", "pubPendingDraftImages===0&&" + TWELVE);
        pass("all 12 A+ pictures arrived in order while their files were still moving");

        js("window.__epub='';window.__save=saveBlob;saveBlob=async(b)=>{window.__epub=await b.text();};document.getElementById('pubExportEpub').click()");
        await("the cover credit in the Kindle EPUB", "window.__epub.includes('Front cover · cropped, with title text added — Invented Person, CC BY-SA 4.0')");
        js("saveBlob=window.__save");
        pass("the Kindle EPUB made on Android names the cover's creator, licence and source");

        if ("true".equals(NativeExportTest.eval(screen, "Boolean(document.getElementById('backupImport'))"))) backup(cover);
        else Log.i("DampyQA", "NOTICE: No backup panel in this build, so its restore check was not run.");

        js("document.querySelector('[data-tab=\"production\"]').click();document.getElementById('pubSaveInputs').click()");
        await("the saved draft", "document.getElementById('toast').textContent==='Publishing inputs saved on this device.'&&!document.getElementById('pubSaveInputs').disabled");
    }

    /** Only when the backup panel of PR #26 is in the build. */
    private void backup(String cover) throws Exception {
        js("document.querySelector('[data-tab=\"home\"]').click();window.__backup='';window.__save=saveBlob;saveBlob=async(b)=>{window.__backup=await b.text();};document.getElementById('backupExport').click()");
        await("a backup file", "window.__backup.includes('Invented Person')");
        js("saveBlob=window.__save");
        pick("backupImport", "backup-too-large/0/backup.json");
        await("the refused backup", "document.getElementById('backupStatus').textContent.endsWith('This backup was not restored. Nothing was changed.')&&document.getElementById('backupReview').classList.contains('hidden')");
        await("the workspace after a refused backup", cover + "320&&" + CREDIT_IS + "&&" + TWELVE);
        js(FIELDS + ".forEach(id=>{document.getElementById(id).value='';});pubAplusAssets.length=0;"
                + "const d=new DataTransfer();d.items.add(new File([window.__backup],'backup.json',{type:'application/json'}));const f=document.getElementById('backupImport');f.files=d.files;f.dispatchEvent(new Event('change',{bubbles:true}))");
        await("the backup to restore", "!document.getElementById('backupReview').classList.contains('hidden')");
        js("window.__old=true;window.__err=[];const st=dampyDraftStore;dampyDraftStore=(m,k,v)=>st(m,k,v).catch(e=>{window.__err.push('store '+m+' '+k+' '+e.name+' '+e.message);throw e;});"
                + "const si=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){try{return si.call(this,k,v);}catch(e){window.__err.push('setItem '+k+' '+String(v).length+' '+e.name);throw e;}};"
                + "window.__sizes=Object.keys(localStorage).map(k=>k+':'+localStorage.getItem(k).length).join(' ');document.getElementById('backupApply').click()");
        await("the restored cover, credit and 12 A+ pictures", "!window.__old&&document.readyState==='complete'&&typeof pubAplusAssets==='object'&&!document.getElementById('pubSaveInputs').disabled&&pubCoverDataUrl.startsWith('data:image/jpeg;base64,')&&" + CREDIT_IS + "&&" + TWELVE);
        pass("an oversized backup changed nothing, and a good one brought back the cover, its credit and 12 A+ pictures");
    }

    private void afterRestart() throws Exception {
        await("the cover, its credit and 12 A+ pictures after an offline restart",
                "pubCoverDataUrl.startsWith('data:image/jpeg;base64,')&&document.getElementById('pubCoverPreview').naturalWidth===320&&" + CREDIT_IS + "&&" + TWELVE);
        pass("the cover, its credit and 12 A+ pictures survived an offline restart in order");
    }

    private void typeCredit() throws Exception {
        js(FIELDS + ".forEach((id,i)=>{const f=document.getElementById(id);f.value=" + CREDIT + "[i];f.dispatchEvent(new Event(i?'input':'change',{bubbles:true}));})");
    }

    private void pick(String field, String path) throws Exception {
        open(field, new Instrumentation.ActivityResult(Activity.RESULT_OK, new Intent().setData(Uri.parse(TestPictures.ROOT + path))));
    }

    private void cancel(String field) throws Exception {
        open(field, new Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null));
    }

    private void open(String field, Instrumentation.ActivityResult result) throws Exception {
        int before = opened;
        answer = result;
        NativeExportTest.tapWebElementById(screen, dev, field);
        long stop = SystemClock.elapsedRealtime() + 15_000;
        while (opened == before && SystemClock.elapsedRealtime() < stop) SystemClock.sleep(100);
        assertEquals("One tap on #" + field + " opens the picker once", before + 1, opened);
    }

    private void js(String script) throws Exception {
        assertEquals("Page script: " + script, "\"ok\"", NativeExportTest.eval(screen,
                "(()=>{try{" + script + ";return 'ok';}catch(e){return String(e);}})()"));
    }

    private void await(String what, String truth) throws Exception {
        long stop = SystemClock.elapsedRealtime() + 30_000;
        do {
            if ("true".equals(NativeExportTest.eval(screen, "(()=>{try{return Boolean(" + truth + ");}catch(e){return false;}})()"))) return;
            SystemClock.sleep(200);
        } while (SystemClock.elapsedRealtime() < stop);
        throw new AssertionError("Missing: " + what + ". Page: " + NativeExportTest.eval(screen, PAGE));
    }

    /** What the page holds, so that a failure says why. No picture or book text. */
    private static final String PAGE = "(()=>{const t=id=>(document.getElementById(id)||{textContent:''}).textContent.slice(0,300);try{return JSON.stringify({pending:pubPendingDraftImages,"
            + "cover:pubCoverDataUrl.slice(0,23)+pubCoverDataUrl.length,width:document.getElementById('pubCoverPreview').naturalWidth,aplus:pubAplusAssets.length,plates:pubPlateAssets.length,"
            + "note:t('pubCoverUpload-note'),plateNote:t('pubPlateUpload-note'),aplusNote:t('pubAplusUpload-note'),toast:t('toast'),status:t('pubStatus'),backup:t('backupStatus'),err:window.__err,sizes:window.__sizes});}catch(e){return String(e);}})()";

    private static void pass(String what) { Log.i("DampyQA", "PASS: " + what + "."); }
}
