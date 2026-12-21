package com.dampy.history;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Xml;

import org.json.JSONArray;
import org.json.JSONObject;
import org.xmlpull.v1.XmlPullParser;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/** Read only the editor's own exports. No arbitrary imports, network lookups or ZIP extraction. */
final class ReviewBook {
    static final String EPUB="01_KINDLE/Book.epub";
    static final String INTERIOR="02_PAPERBACK/Interior_6x9_No_Bleed.pdf";
    static final String METADATA="05_METADATA/Book_Metadata.json";
    static final String COVER="01_KINDLE/Front_Cover.jpg";
    private static final String LAST="last-review.zip";
    final File archive;
    final JSONObject metadata;
    final JSONArray sections=new JSONArray();
    final int pages;
    final boolean sample;

    static ReviewBook load(Context context) throws Exception {
        File saved=new File(context.getNoBackupFilesDir(),LAST);
        if(saved.isFile()) return new ReviewBook(saved,false);
        File demo=new File(context.getNoBackupFilesDir(),"synthetic-v1.zip");
        if(!demo.exists()){
            File temp=File.createTempFile("sample",".tmp",context.getCacheDir());
            try {
                try(ZipOutputStream out=new ZipOutputStream(new FileOutputStream(temp))){
                    SyntheticEdition.write(out);
                }
                if(!temp.renameTo(demo))throw new IOException("Could not save offline sample");
            } finally { temp.delete(); }
        }
        return new ReviewBook(demo,true);
    }

    // Preserve the exact archive, including optional files supplied by later web versions.
    static boolean remember(Context context, File staged) {
        try {
            new ReviewBook(staged,false);
            return staged.renameTo(new File(context.getNoBackupFilesDir(),LAST));
        } catch(Exception ex) { return false; }
    }

    private ReviewBook(File file,boolean demo) throws Exception {
        archive=file;
        sample=demo;
        try(ZipFile zip=new ZipFile(file)){
            metadata=json(zip,METADATA);
            JSONObject report=json(zip,"PACKAGE_REVIEW.json");
            if(!demo && !"FILES_ASSEMBLED_MANUAL_KDP_REVIEW_REQUIRED".equals(report.optString("status")))
                throw new IOException("Incomplete review package");
            pages=report.getJSONObject("print").getInt("pdfPages");
            if(zip.getEntry(INTERIOR)==null || !metadata.has("title"))throw new IOException("Missing print edition");
            try(ZipInputStream epub=new ZipInputStream(zip.getInputStream(zip.getEntry(EPUB)))){
                ZipEntry entry;
                while((entry=epub.getNextEntry())!=null){
                    if(entry.getName().matches("OEBPS/chapter[0-9]+\\.xhtml")) sections.put(chapter(epub));
                }
            }
            if(sections.length()==0)throw new IOException("Empty book");
        }
    }

    private static JSONObject json(ZipFile zip,String key) throws Exception {
        try(InputStream in=zip.getInputStream(zip.getEntry(key))){
            ByteArrayOutputStream bytes=new ByteArrayOutputStream();
            byte[] buf=new byte[8192];
            int len;
            while((len=in.read(buf))!=-1) {
                if(bytes.size()+len>1024*1024)throw new IOException("Large metadata");
                bytes.write(buf,0,len);
            }
            return new JSONObject(bytes.toString(StandardCharsets.UTF_8.name()));
        }
    }

    private static JSONObject chapter(InputStream in) throws Exception {
        XmlPullParser xml=Xml.newPullParser();
        xml.setInput(in,"UTF-8");
        StringBuilder text=new StringBuilder();
        JSONObject section=new JSONObject();
        JSONArray pictures=new JSONArray();
        boolean body=false;
        for(int event=xml.getEventType(); event!=XmlPullParser.END_DOCUMENT; event=xml.next()){
            String tag=xml.getName();
            if(event==XmlPullParser.START_TAG){
                if("body".equals(tag)) body=true;
                if("h1".equals(tag)) section.put("title",xml.nextText());
                if("img".equals(tag))pictures.put(new JSONObject()
                        .put("src","OEBPS/"+xml.getAttributeValue(null,"src"))
                        .put("caption",xml.getAttributeValue(null,"alt")));
                if("a".equals(tag))text.append(xml.getAttributeValue(null,"href")).append(' ');
                if("figcaption".equals(tag))xml.nextText();
                if("br".equals(tag))text.append('\n');
            } else if(event==XmlPullParser.TEXT && body) text.append(xml.getText());
            else if(event==XmlPullParser.END_TAG && ("p".equals(tag)||"li".equals(tag)))text.append("\n\n");
        }
        return section.put("text",text.toString().trim()).put("pictures",pictures);
    }

    Bitmap image(String path) throws IOException {
        BitmapFactory.Options options=new BitmapFactory.Options();
        options.inSampleSize=2;
        try(ZipFile zip=new ZipFile(archive)){
            if(COVER.equals(path)){
                ZipEntry cover=zip.getEntry(COVER);
                if(cover==null)return null;
                try(InputStream in=zip.getInputStream(cover)){return BitmapFactory.decodeStream(in,null,options);}
            }
            try(ZipInputStream epub=new ZipInputStream(zip.getInputStream(zip.getEntry(EPUB)))){
                ZipEntry entry;
                while((entry=epub.getNextEntry())!=null)
                    if(path.equals(entry.getName()))return BitmapFactory.decodeStream(epub,null,options);
            }
        }
        return null;
    }
}
