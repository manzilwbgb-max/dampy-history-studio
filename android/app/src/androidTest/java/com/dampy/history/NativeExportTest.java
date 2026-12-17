package com.dampy.history;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertNotNull;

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
    private static final Pattern SAVE = Pattern.compile("^save$", Pattern.CASE_INSENSITIVE);

    @Test
    public void offlineStoryRoundTrip() throws Exception {
        UiDevice dev = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
        try (ActivityScenario<MainActivity> screen = ActivityScenario.launch(MainActivity.class)) {
            // CI runs the second phase in a new process, with the same app data.
            if ("reopen".equals(InstrumentationRegistry.getArguments().getString("dampyPhase"))) {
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

            assertEquals("\"started\"",eval(screen, """
                (() => {
                  window.__dampyQaBundle='preparing';
                  (async()=>{
                    const set=(id,v)=>{document.getElementById(id).value=v;};
                    const check=id=>{document.getElementById(id).checked=true;};
                    const source=pubPlateAssets[0].data;
                    const sentence='This synthetic book validates native export without private manuscripts, live cover artwork, or retailer access. ';
                    const chapterBody=Array.from({length:12},()=>sentence.repeat(24)).join('\\n\\n');
                    set('pubManuscript',Array.from({length:6},(_,i)=>'Chapter '+(i+1)+': Android bundle '+(i+1)+'\\n\\n'+chapterBody).join('\\n\\n'));
                    set('pubReferences',pubSplitChapters(pubReadInputs().manuscript).map((c,i)=>(i+1)+' | Synthetic bibliography '+i+' | https://example.org/native-fixture/'+i).join('\\n'));
                    set('pubPlateTarget','60');
                    set('pubHcWidth','13.800');set('pubHcHeight','10.400');
                    set('pubAplusCopy','Synthetic sample used only for verifying an illustrated editorial layout.');
                    pubPlateAssets.splice(0,pubPlateAssets.length,...Array.from({length:60},(_,i)=>({
                      name:'bundle-qa-'+i+'.jpg',data:source,width:1500,height:1000,type:'image/jpeg',
                      caption:'Test plate '+(i+1),origin:'original',credit:'Synthetic format test only'
                    })));
                    pubAplusAssets.splice(0,pubAplusAssets.length,{name:'test-aplus.jpg',data:source,layout:'overlay',module:'1',alt:'A synthetic illustration for Android bundle format testing'});
                    const coverCanvas=document.createElement('canvas');
                    coverCanvas.width=1600;coverCanvas.height=2560;
                    const coverContext=coverCanvas.getContext('2d');
                    coverContext.fillStyle='#304458';
                    coverContext.fillRect(0,0,coverCanvas.width,coverCanvas.height);
                    pubRequireKindleCoverResolution(coverCanvas.width,coverCanvas.height);
                    pubCoverDataUrl=coverCanvas.toDataURL('image/jpeg',0.93);
                    check('pubPrintRights');check('pubIllustratedEpub');check('pubAplusReviewed');
                    const p=pubReadInputs(),interior=await DampyProductionPDF.build(pubCheckedPrintConfig(p,true)),pages=Math.ceil(interior.pageCount/2)*2;
                    if(pages<75||pages>550)throw Error('Synthetic page count outside the hardcover fixture: '+pages);
                    for(const [id,w,h] of [['pubPaperbackCoverPdf',12.25+pubSpineWidth({...p,pages}),9.25],['pubHardcoverCoverPdf',p.hcW,p.hcH]]){
                      const pdf=await PDFLib.PDFDocument.create();pdf.addPage([w*72,h*72]);
                      const files=new DataTransfer();
                      files.items.add(new File([await pdf.save()],'fixture-only.pdf',{type:'application/pdf'}));
                      document.getElementById(id).files=files.files;
                    }
                    set('pubStoryDescription','A synthetic history story used to test a single KDP review package on Android.');
                    set('pubStoryKeywords','ancient history\\narchaeology sources\\nhistory illustration');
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
            waitForPersistedExports(6);
            eval(screen, """
                (() => {
                  const data=new Uint8Array(16*1024*1024);
                  for(let i=0;i<data.length;i++)data[i]=(i*31+7)&255;
                  saveBlob(createZipBlob([{name:'fixture.bin',data}]),'dampy-native-stream-fixture.zip');
                  return true;
                })()
                """);
            saveInDownloads(dev, "16 MB streamed export");
            waitForPersistedExports(7);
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
            waitForPersistedExports(8);
        }
    }

    private static void checkColdReopen(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        assertTrue("Relaunch fell back to the sample",
                dev.wait(Until.hasObject(By.text("Dampy Android Export QA")),30_000));
        assertTrue(tapFresh(dev,10_000,By.text("Read book")));
        assertTrue("Saved chapter missing after process restart",
                dev.wait(Until.hasObject(By.textContains("Android bundle 1")),15_000));
        assertTrue("Saved illustration did not decode",
                dev.wait(Until.hasObject(By.desc("Test plate 1")),15_000));
        assertTrue(tapFresh(dev,10_000,By.text("‹  Library")));
        assertTrue(tapFresh(dev,10_000,By.text("Book ZIP")));
        saveInDownloads(dev,"cold-start copy of the saved book","dampy-cold-copy.zip");
        waitForPersistedExports(1);
        assertTrue(tapFresh(dev,10_000,By.text("Studio")));
        awaitEditor(screen);
        // The explicit local save precedes the separate, larger export fixture.
        assertEquals("Saved editor text lost after process restart","true",eval(screen,
                "document.getElementById('pubManuscript').value.endsWith(' An offline edit.')"));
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
            String answer = eval(screen, "Boolean(document.getElementById('pubManuscript')?.getClientRects().length && document.getElementById('pubExportEpub') && window.DampyAndroid && window.DampyProductionPDF)");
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
