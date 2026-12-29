package com.dampy.history;

import android.app.AlertDialog;
import android.animation.ValueAnimator;
import android.os.Build;
import android.provider.Settings;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;

/** Android home and typesize-adjustable reader, independent of the browser runtime. */
final class StudioLibrary {
    private final ReviewBook book;
    private static final int INK=0xff0a171b, PANEL=0xff14282c, GOLD=0xfff4ca82,
            PAPER=0xfffff6df, SOFT=0xffc9d7d7, LINE=0xff304447, FOIL=0x66f4ca82;
    private final MainActivity app;
    private final SharedPreferences prefs;
    private final JSONObject edition;
    private final JSONArray chapters;
    private final ExecutorService loader=Executors.newSingleThreadExecutor();
    private final LinearLayout root;
    private Bitmap art;
    private boolean reading, discovering;
    private TextView body;
    private ScrollView scroll;

    StudioLibrary(MainActivity app, ReviewBook book) {
        this.app=app;
        this.book=book;
        edition=book.metadata;
        chapters=book.sections;
        prefs=app.getSharedPreferences("dampy-reader",Context.MODE_PRIVATE);
        if(!edition.optString("title").equals(prefs.getString("title","")))
            prefs.edit().putString("title",edition.optString("title")).putInt("section",0).apply();
        root=stack(false);
        root.setBackgroundColor(INK);
        app.setContentView(root);
        app.applySystemBarPadding(root);
        app.getWindow().setStatusBarColor(INK);
        app.getWindow().setNavigationBarColor(INK);
        home();
    }

    private int dp(int value) {
        return Math.round(value*app.getResources().getDisplayMetrics().density);
    }
    private LinearLayout stack(boolean row) {
        LinearLayout layout=new LinearLayout(app);
        layout.setOrientation(row?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        if(row)layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }
    private void inset(View item,int x,int y) { item.setPadding(dp(x),dp(y),dp(x),dp(y)); }
    private void space(LinearLayout parent,int height) { parent.addView(new View(app),1,dp(height)); }
    private void weight(LinearLayout parent,View view) {
        boolean row=parent.getOrientation()==LinearLayout.HORIZONTAL;
        parent.addView(view,new LinearLayout.LayoutParams(row?0:MATCH_PARENT,row?WRAP_CONTENT:0,1));
    }
    private void rule(LinearLayout parent) {
        View line=new View(app);
        line.setBackgroundColor(LINE);
        parent.addView(line,MATCH_PARENT,Math.max(1,dp(1)));
    }
    private TextView label(String value,int size,int color) {
        TextView text=new TextView(app);
        text.setText(value);
        text.setTextSize(size);
        text.setTextColor(color);
        text.setIncludeFontPadding(false);
        return text;
    }
    private TextView heading(String value,int size) {
        TextView text=label(value,size,PAPER);
        text.setTypeface(Typeface.SERIF);
        return text;
    }
    private GradientDrawable shape(int color,int stroke) {
        return shape(color,stroke,13);
    }
    private GradientDrawable shape(int color,int stroke,int radiusDp) {
        GradientDrawable drawable=new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radiusDp));
        if(stroke!=0)drawable.setStroke(Math.max(1,dp(1)),stroke);
        return drawable;
    }
    private TextView button(String title, int icon, boolean primary, Runnable action) {
        TextView t=label(title,14,primary?INK:PAPER);
        t.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        t.setGravity(Gravity.CENTER);
        t.setMinHeight(dp(48));
        t.setMinWidth(dp(48));
        inset(t,9,10);
        if(icon!=0) {
            t.setCompoundDrawablesRelativeWithIntrinsicBounds(drawable(icon,primary?INK:GOLD),null,null,null);
            t.setCompoundDrawablePadding(dp(5));
        }
        t.setBackground(new RippleDrawable(ColorStateList.valueOf(0x339bb9b9),
                primary?shape(GOLD,0):shape(PANEL,LINE),null));
        t.setOnClickListener(v->action.run());
        t.setFocusable(true);
        t.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host,
                    android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host,info);
                info.setClassName(android.widget.Button.class.getName());
            }
        });
        return t;
    }
    private Drawable drawable(int id,int color) {
        Drawable icon=app.getDrawable(id).mutate();
        icon.setTint(color);
        return icon;
    }
    private void padRow(LinearLayout row,View left, View right) {
        weight(row,left);
        row.addView(new View(app),dp(10),1);
        weight(row,right);
    }
    private void section(LinearLayout parent,String text) {
        TextView tag=label(text,11,GOLD);
        tag.setLetterSpacing(.14f);
        tag.setTypeface(Typeface.DEFAULT_BOLD);
        parent.addView(tag);
    }
    private LinearLayout page(String title) {
        root.removeAllViews();
        LinearLayout bar=stack(true);
        inset(bar,18,9);
        if(reading) {
            TextView back=button("‹  Library",0,false,this::home);
            bar.addView(back);
            // Only consume remaining width; a bare View with wrap_content height
            // otherwise measures to the available screen height.
            bar.addView(new View(app),new LinearLayout.LayoutParams(0,0,1));
            bar.addView(button("Contents",R.drawable.dampy_list,false,this::contents));
        } else {
            TextView brand=label("DAMPY STUDIO",15,PAPER);
            brand.setTypeface(Typeface.DEFAULT_BOLD);
            brand.setLetterSpacing(.11f);
            // Keep the approved gold gradient. Navigation glyphs use a single tint.
            Drawable mark=app.getDrawable(R.drawable.dampy_brand_mark);
            if (mark != null) {
                mark.setBounds(0,0,dp(36),dp(36));
                brand.setCompoundDrawablesRelative(mark,null,null,null);
                brand.setCompoundDrawablePadding(dp(9));
            }
            weight(bar,brand);
            TextView more=button("Contents",0,false,this::contents);
            more.setTextSize(12);
            more.setMinHeight(dp(48));
            more.setMinWidth(dp(48));
            bar.addView(more);
        }
        root.addView(bar);
        rule(root);
        scroll=new ScrollView(app);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setContentDescription(title);
        weight(root,scroll);
        LinearLayout content=stack(false);
        scroll.addView(content,new ScrollView.LayoutParams(MATCH_PARENT,WRAP_CONTENT));
        return content;
    }
    private void navItem(LinearLayout bar,String text,int icon,boolean active,Runnable action) {
        TextView item=button(text,0,false,action);
        int color=active?GOLD:SOFT;
        item.setTextColor(color);
        item.setTextSize(12);
        item.setBackground(new RippleDrawable(ColorStateList.valueOf(0x253b6664),
                shape(active?PANEL:INK,0),null));
        item.setCompoundDrawablesRelativeWithIntrinsicBounds(null,drawable(icon,color),null,null);
        item.setCompoundDrawablePadding(dp(3));
        item.setSelected(active);
        weight(bar,item);
    }
    private void nav() {
        rule(root);
        LinearLayout bar=stack(true);
        inset(bar,10,5);
        navItem(bar,"Library",R.drawable.dampy_book,!discovering,this::home);
        navItem(bar,"Discover",R.drawable.dampy_compass,discovering,this::discover);
        navItem(bar,"Studio",R.drawable.dampy_studio,false,app::openEditor);
        root.addView(bar);
    }
    private void picture(ImageView view,String path,String plateCaption) {
        boolean hero=plateCaption==null;
        if(hero && art!=null){view.setImageBitmap(art); return;}
        view.setTag(path);
        if(!hero){
            view.setContentDescription(null);
            view.setImageDrawable(null);
        }
        loader.execute(()->{
            try {
                Bitmap bitmap=book.image(path);
                app.runOnUiThread(()->{
                    // A slower decode must not replace a newer illustration.
                    if(app.isDestroyed() || bitmap==null || !path.equals(view.getTag()))return;
                    if(hero)art=bitmap;
                    view.setImageBitmap(bitmap);
                    if(!hero)view.setContentDescription(plateCaption);
                });
            } catch(IOException ex){ Log.w("DampyWeb","Could not load illustration"); }
        });
    }
    private void home() {
        reading=discovering=false;
        LinearLayout content=page("Library");
        FrameLayout hero=new FrameLayout(app);
        int height=Math.max(236,Math.min(384,Math.round(app.getResources().getConfiguration().screenHeightDp*.43f)));
        LinearLayout.LayoutParams heroParams=new LinearLayout.LayoutParams(MATCH_PARENT,dp(height));
        heroParams.setMargins(dp(16),dp(12),dp(16),dp(4));
        hero.setBackground(shape(PANEL,0,16));
        hero.setClipToOutline(true);
        hero.setElevation(dp(8));
        if(Build.VERSION.SDK_INT>=28){
            hero.setOutlineAmbientShadowColor(0x88000000);
            hero.setOutlineSpotShadowColor(0xaa000000);
        }
        hero.setForeground(new RippleDrawable(ColorStateList.valueOf(0x33f4ca82),
                null,shape(0xffffffff,0,16)));
        content.addView(hero,heroParams);
        ImageView image=new ImageView(app);
        image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        image.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        hero.addView(image,MATCH_PARENT,MATCH_PARENT);
        image.setImageResource(R.drawable.qa_harbour);
        if(!book.sample)picture(image,ReviewBook.COVER,null);
        View shade=new View(app);
        shade.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        shade.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{0x100a171b,0x060a171b,0x380a171b,0xdf0a171b,0xf20a171b}));
        hero.addView(shade,MATCH_PARENT,MATCH_PARENT);
        // Subtle archival hardcover spine-fold crease along the leading edge.
        View spine=new View(app);
        spine.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        spine.setBackground(new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{0x66040b0d,0x22fff6df,0x3a040b0d,0x000a171b}));
        hero.addView(spine,new FrameLayout.LayoutParams(dp(14),MATCH_PARENT,Gravity.START));
        // Subtle gold foil edge hairline framing the tactile cover card.
        View foilFrame=new View(app);
        foilFrame.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        foilFrame.setBackground(shape(0x00000000,FOIL,16));
        hero.addView(foilFrame,MATCH_PARENT,MATCH_PARENT);
        LinearLayout details=stack(false);
        details.setPadding(dp(22),0,dp(18),dp(18));
        section(details,book.sample?"SYNTHETIC SAMPLE":"YOUR SAVED EDITION");
        space(details,7);
        TextView title=heading(edition.optString("title"),app.getResources().getConfiguration().screenWidthDp<360?29:34);
        if(Build.VERSION.SDK_INT>=28)title.setAccessibilityHeading(true);
        title.setMaxLines(3);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        details.addView(title);
        hero.addView(details,new FrameLayout.LayoutParams(MATCH_PARENT,WRAP_CONTENT,Gravity.BOTTOM));
        LinearLayout intro=stack(false);
        inset(intro,21,13);
        content.addView(intro);
        String author=edition.optString("author","DAMPY");
        TextView byline=label(author+"    ·    "+chapters.length()+" sections    ·    "+book.pages+" pages",13,GOLD);
        intro.addView(byline);
        space(intro,16);
        LinearLayout actions=stack(true);
        int last=Math.min(chapters.length()-1,prefs.getInt("section",0));
        hero.setOnClickListener(v->read(last,true));
        hero.setFocusable(true);
        hero.setContentDescription((last>0?"Continue reading: ":"Read book: ")
                +edition.optString("title")+" by "+author);
        hero.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host,
                    android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host,info);
                info.setClassName(android.widget.Button.class.getName());
            }
        });
        String stem=book.sample?"dampy-offline-qa":MainActivity.sanitizeFileName(edition.optString("title"));
        if(stem.length()>54)stem=stem.substring(0,54);
        final String filename=stem;
        padRow(actions,button(last>0?"Continue":"Read book",R.drawable.dampy_book,true,()->read(last,true)),
                button("Book ZIP",R.drawable.dampy_save,false,()->app.saveEdition(book,null,filename+".zip","application/zip")));
        intro.addView(actions);
        if(last>0){
            JSONObject saved=chapters.optJSONObject(last);
            if(saved!=null){
                space(intro,8);
                TextView resume=label("Continue at "+saved.optString("title"),13,SOFT);
                resume.setMaxLines(2);
                resume.setEllipsize(android.text.TextUtils.TruncateAt.END);
                intro.addView(resume);
            }
        }
        space(intro,10);
        LinearLayout formats=stack(true);
        padRow(formats,button("Kindle EPUB",0,false,()->app.saveEdition(book,ReviewBook.EPUB,filename+".epub","application/epub+zip")),
                button("Print PDF",0,false,()->app.saveEdition(book,ReviewBook.INTERIOR,filename+".pdf","application/pdf")));
        intro.addView(formats);
        space(intro,16);
        TextView hook=label(edition.optString("description"),16,SOFT);
        hook.setLineSpacing(dp(4),1);
        intro.addView(hook);
        space(intro,22);
        intro.addView(button("Open editor",R.drawable.dampy_studio,false,app::openEditor));
        space(intro,14);
        LinearLayout workflowCard=stack(false);
        workflowCard.setBackground(shape(PANEL,LINE,14));
        inset(workflowCard,14,12);
        section(workflowCard,"STUDIO WORKFLOW");
        space(workflowCard,6);
        TextView workflowSteps=label("Weekly research  →  Book plan  →  Lab & Backup  →  Production (A+ order, EPUB, 6×9 PB/HC)  →  Royalties & 90-day Select / wide.",12,SOFT);
        workflowSteps.setLineSpacing(dp(3),1);
        workflowCard.addView(workflowSteps);
        intro.addView(workflowCard);
        space(intro,12);
        intro.addView(label("Keep a separate backup. Only the latest saved review ZIP stays in this library.",13,SOFT));
        nav();
        title.postOnAnimation(()->{
            if(title.isShown())Log.i("DampyWeb","DAMPY_LIBRARY_READY");
        });
    }
    private void keywordList(LinearLayout parent, JSONArray words) {
        StringBuilder draft=new StringBuilder();
        for(int i=0;i<words.length();i++){
            if(i>0) draft.append('\n');
            draft.append(words.optString(i));
        }
        TextView phrases=label(draft.toString(),14,SOFT);
        phrases.setTextIsSelectable(true);
        phrases.setLineSpacing(dp(6),1);
        parent.addView(phrases);
        space(parent,14);
        parent.addView(button("Copy keywords",0,false,()->{
            ClipboardManager clipboard=(ClipboardManager)app.getSystemService(Context.CLIPBOARD_SERVICE);
            clipboard.setPrimaryClip(ClipData.newPlainText("DAMPY keywords",draft.toString()));
            Toast.makeText(app,"Keywords copied",Toast.LENGTH_SHORT).show();
        }));
    }
    private void discover() {
        reading=false;
        discovering=true;
        LinearLayout content=page("Book keywords");
        inset(content,20,20);
        section(content,"DISCOVER");
        space(content,12);
        TextView keywordsTitle=heading("Book keywords",28);
        if(Build.VERSION.SDK_INT>=28)keywordsTitle.setAccessibilityHeading(true);
        content.addView(keywordsTitle);
        space(content,12);
        content.addView(label(edition.optString("title"),16,GOLD));
        space(content,16);
        JSONArray words=edition.optJSONArray("keywords");
        if(words!=null && words.length()>0)keywordList(content,words);
        space(content,18);
        content.addView(label("Open Studio for weekly research & writing packages, Lab & Backup, Royalties estimator, KDP Select 90-day transition, and A+ order tools.",15,SOFT));
        space(content,12);
        content.addView(button("Open editor",R.drawable.dampy_studio,true,app::openEditor));
        nav();
    }
    private void contents() {
        String[] names=new String[chapters.length()];
        for(int i=0;i<names.length;i++)names[i]=chapters.optJSONObject(i).optString("title");
        new AlertDialog.Builder(app).setTitle("Chapters & sources").setItems(names,(dialog,index)->read(index))
                .setNegativeButton("Close",null).show();
    }
    private boolean allowOpeningMotion() {
        if(Build.VERSION.SDK_INT>=26)return ValueAnimator.areAnimatorsEnabled();
        return Settings.Global.getFloat(app.getContentResolver(),
                Settings.Global.ANIMATOR_DURATION_SCALE,1f)>0f;
    }
    private void read(int index) { read(index,false); }
    private void read(int index, boolean fromCover) {
        reading=true;
        discovering=false;
        JSONObject section=chapters.optJSONObject(index);
        prefs.edit().putInt("section",index).apply();
        LinearLayout content=page(section.optString("title"));
        int pad=Math.max(21,(app.getResources().getConfiguration().screenWidthDp-600)/2);
        inset(content,pad,18);
        LinearLayout sizes=stack(true);
        TextView indexLabel=label("SECTION  "+(index+1)+" / "+chapters.length(),12,GOLD);
        weight(sizes,indexLabel);
        TextView smaller=button(" A− ",0,false,()->resize(-2));
        smaller.setMinWidth(dp(48));
        smaller.setContentDescription("Decrease reading text size");
        sizes.addView(smaller);
        sizes.addView(new View(app),dp(6),1);
        TextView larger=button(" A+ ",0,false,()->resize(2));
        larger.setMinWidth(dp(48));
        larger.setContentDescription("Increase reading text size");
        sizes.addView(larger);
        content.addView(sizes);
        space(content,10);
        // Section position only. This intentionally makes no claim about pages read.
        android.widget.ProgressBar sectionPosition=new android.widget.ProgressBar(
                app,null,android.R.attr.progressBarStyleHorizontal);
        sectionPosition.setMax(chapters.length());
        sectionPosition.setProgress(index+1);
        sectionPosition.setProgressTintList(ColorStateList.valueOf(GOLD));
        sectionPosition.setProgressBackgroundTintList(ColorStateList.valueOf(LINE));
        // The nearby text already announces the position; do not repeat it in TalkBack.
        sectionPosition.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        content.addView(sectionPosition,MATCH_PARENT,dp(4));
        space(content,18);
        TextView sectionTitle=heading(section.optString("title").replaceFirst("^\\d+ · ",""),28);
        if(Build.VERSION.SDK_INT>=28)sectionTitle.setAccessibilityHeading(true);
        sectionTitle.setIncludeFontPadding(true);
        content.addView(sectionTitle);
        space(content,20);
        JSONArray pictures=section.optJSONArray("pictures");
        if(pictures!=null && pictures.length()>0){
            ImageView illustration=new ImageView(app);
            illustration.setScaleType(ImageView.ScaleType.FIT_CENTER);
            TextView caption=label("",13,SOFT);
            if(pictures.length()>1){
                LinearLayout controls=stack(true);
                padRow(controls,
                        button("Previous illustration",0,false,()->showPlate(illustration,caption,pictures,-1)),
                        button("Next illustration",0,false,()->showPlate(illustration,caption,pictures,1)));
                content.addView(controls);
                space(content,9);
            }
            if(pictures.length()==1){
                illustration.setAdjustViewBounds(true);
                illustration.setMaxHeight(dp(355));
            }
            content.addView(illustration,MATCH_PARENT,pictures.length()==1 ? WRAP_CONTENT : dp(215));
            space(content,9);
            content.addView(caption);
            showPlate(illustration,caption,pictures,0);
            space(content,18);
        }
        body=heading(section.optString("text"),prefs.getInt("font",19));
        body.setIncludeFontPadding(true);
        body.setLineSpacing(dp(4),1.10f);
        body.setTextIsSelectable(true);
        content.addView(body);
        rule(root);
        LinearLayout foot=stack(true);
        inset(foot,14,8);
        boolean end=index==chapters.length()-1;
        padRow(foot,button(index==0?"Library":"‹  Previous",0,false,()->{if(index==0)home();else read(index-1);}),
                button(end?"Finish":"Next  ›",0,true,()->{if(end)home();else read(index+1);}));
        root.addView(foot);
        // Preserve the established cover-to-reader flow. Only the first opening
        // gets a short reveal; navigation and reduced-motion opens stay instant.
        android.view.accessibility.AccessibilityManager a11y=app.getSystemService(
                android.view.accessibility.AccessibilityManager.class);
        if(fromCover && allowOpeningMotion() && (a11y==null || !a11y.isTouchExplorationEnabled())){
            content.setAlpha(.88f);
            content.setTranslationY(dp(8));
            content.animate().alpha(1f).translationY(0f).setDuration(160)
                    .setInterpolator(new DecelerateInterpolator()).start();
        }
    }
    private void showPlate(ImageView view,TextView caption,JSONArray pictures,int delta) {
        int current=caption.getTag()==null ? 0 : (int)caption.getTag();
        int index=(current+delta+pictures.length())%pictures.length();
        JSONObject plate=pictures.optJSONObject(index);
        String text=plate.optString("caption");
        caption.setTag(index);
        caption.setText(pictures.length()==1 ? text : (index+1)+" / "+pictures.length()+"   "+text);
        picture(view,plate.optString("src"),text);
    }
    private void resize(int delta) {
        int size=Math.min(31,Math.max(15,prefs.getInt("font",19)+delta));
        prefs.edit().putInt("font",size).apply();
        body.setTextSize(size);
    }
    boolean back() {
        if(!reading&&!discovering)return false;
        home();
        return true;
    }
    void release() { loader.shutdownNow(); }
}
