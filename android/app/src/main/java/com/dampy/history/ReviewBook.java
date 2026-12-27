package com.dampy.history;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Log;
import android.util.Xml;

import org.json.JSONArray;
import org.json.JSONObject;
import org.xmlpull.v1.XmlPullParser;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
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
    static final String MANIFEST="00_START_HERE/FILE_MANIFEST.json";
    private static final String LAST="last-review.zip";
    private static final String SET_ASIDE="last-review.unreadable.zip";
    final File archive;
    final JSONObject metadata;
    final JSONArray sections=new JSONArray();
    final int pages;
    final boolean sample;
    /** True when a saved edition failed validation and was moved aside for the sample. */
    boolean setAsideInvalidSave;

    static ReviewBook load(Context context) throws Exception {
        File saved=new File(context.getNoBackupFilesDir(),LAST);
        boolean setAside=false;
        if(saved.isFile()) {
            try {
                return new ReviewBook(saved,false);
            } catch(Exception invalid) {
                // A damaged file, or one written by a version with different rules, must not
                // lock the library for good. Keep a copy aside and fall back to the sample.
                Log.w("DampyReview", "Saved edition rejected: " + invalid.getClass().getSimpleName());
                File aside=new File(context.getNoBackupFilesDir(),SET_ASIDE);
                if(aside.exists() && !aside.delete()) Log.w("DampyReview","Could not replace the set-aside edition");
                if(!saved.renameTo(aside) && !saved.delete()) throw invalid;
                setAside=true;
            }
        }
        File demo=new File(context.getNoBackupFilesDir(),"synthetic-v1.zip");
        if(!demo.exists()){
            File temp=File.createTempFile("sample",".tmp",context.getCacheDir());
            try {
                try(FileOutputStream fos=new FileOutputStream(temp);
                    ZipOutputStream out=new ZipOutputStream(fos)){
                    SyntheticEdition.write(out);
                    out.finish();
                    fos.flush();
                    fos.getFD().sync();
                }
                if(!temp.renameTo(demo) && !ReviewBookChecks.replaceFileAtomically(temp,demo))
                    throw new IOException("Could not save offline sample");
            } finally { temp.delete(); }
        }
        ReviewBook sampleBook=new ReviewBook(demo,true);
        sampleBook.setAsideInvalidSave=setAside;
        return sampleBook;
    }

    // Preserve the exact archive, including optional files supplied by later web versions.
    static boolean remember(Context context, File staged) {
        try {
            new ReviewBook(staged,false);
            File target=new File(context.getNoBackupFilesDir(),LAST);
            return ReviewBookChecks.replaceFileAtomically(staged,target);
        } catch(Exception ex) {
            Log.w("DampyReview", "Review archive rejected: " + ex.getClass().getSimpleName());
            return false;
        }
    }

    private ReviewBook(File file,boolean demo) throws Exception {
        if(file==null || !file.isFile()) throw new IOException("Missing review archive");
        if(file.length()>ReviewBookChecks.MAX_ARCHIVE_BYTES) throw new IOException("Review archive too large");
        archive=file;
        sample=demo;
        try(ZipFile zip=new ZipFile(file)){
            Set<String> archiveEntries=ReviewBookChecks.validateArchiveStructure(zip);
            if(zip.getEntry(MANIFEST)!=null) verifyManifest(zip,archiveEntries);
            metadata=json(zip,METADATA);
            JSONObject report=json(zip,"PACKAGE_REVIEW.json");
            if(!demo && !"FILES_ASSEMBLED_MANUAL_KDP_REVIEW_REQUIRED".equals(report.optString("status")))
                throw new IOException("Incomplete review package");
            pages=report.getJSONObject("print").getInt("pdfPages");
            if(zip.getEntry(INTERIOR)==null || !metadata.has("title"))throw new IOException("Missing print edition");
            int epubEntries=0;
            long totalEpubBytes=0;
            int totalChapterChars=0;
            byte[] drainBuf=new byte[16*1024];
            try(InputStream epubRaw=ReviewBookChecks.openEntry(zip,EPUB);
                ReviewBookChecks.BoundedInputStream epubLimit=new ReviewBookChecks.BoundedInputStream(
                        epubRaw,ReviewBookChecks.MAX_EPUB_BYTES,true);
                ZipInputStream epub=new ZipInputStream(epubLimit)){
                ZipEntry entry;
                while((entry=epub.getNextEntry())!=null){
                    if(++epubEntries>ReviewBookChecks.MAX_EPUB_ENTRIES)
                        throw new IOException("EPUB contains too many entries");
                    if(!ReviewBookChecks.isSafeEntryPath(entry.getName()))
                        throw new IOException("Unsafe EPUB entry path");
                    long remainingTotal=ReviewBookChecks.MAX_TOTAL_UNCOMPRESSED_BYTES-totalEpubBytes;
                    if(entry.getName().matches("OEBPS/chapter[0-9]+\\.xhtml")){
                        ReviewBookChecks.BoundedInputStream chapterLimit=new ReviewBookChecks.BoundedInputStream(
                                epub,Math.min(ReviewBookChecks.MAX_CHAPTER_BYTES,remainingTotal),false);
                        JSONObject section=chapter(chapterLimit);
                        long chapterRead=chapterLimit.getBytesRead();
                        long chapterDrained=ReviewBookChecks.drainEntryBounded(
                                epub,
                                ReviewBookChecks.MAX_CHAPTER_BYTES-chapterRead,
                                remainingTotal-chapterRead,
                                drainBuf);
                        totalEpubBytes+=chapterRead+chapterDrained;
                        int chapterChars=section.optString("title").length()+section.optString("text").length();
                        JSONArray pictures=section.optJSONArray("pictures");
                        if(pictures!=null){
                            for(int i=0;i<pictures.length();i++){
                                JSONObject pic=pictures.optJSONObject(i);
                                if(pic!=null) chapterChars+=pic.optString("caption").length();
                            }
                        }
                        if(chapterChars>ReviewBookChecks.MAX_TOTAL_CHAPTER_CHARS-totalChapterChars)
                            throw new IOException("Book chapter text exceeds safe size limit");
                        totalChapterChars+=chapterChars;
                        sections.put(section);
                    } else {
                        totalEpubBytes+=ReviewBookChecks.drainEntryBounded(
                                epub,ReviewBookChecks.MAX_EPUB_ENTRY_BYTES,remainingTotal,drainBuf);
                    }
                }
            }
            if(sections.length()==0)throw new IOException("Empty book");
        }
    }

    private static void verifyManifest(ZipFile zip, Set<String> archiveEntries) throws Exception {
        JSONObject manifest=json(zip,MANIFEST);
        if(!"DAMPY_STORY_REVIEW_V1".equals(manifest.optString("schema")))
            throw new IOException("Unsupported manifest schema");
        JSONArray array=manifest.getJSONArray("entries");
        if(array.length()>ReviewBookChecks.MAX_ZIP_ENTRIES)
            throw new IOException("Manifest contains too many entries");
        List<ReviewBookChecks.ManifestEntry> items=new ArrayList<>(array.length());
        for(int i=0;i<array.length();i++){
            JSONObject obj=array.getJSONObject(i);
            String path=obj.optString("path","");
            long bytes=obj.optLong("bytes",-1);
            String sha256=obj.optString("sha256","");
            items.add(new ReviewBookChecks.ManifestEntry(path,bytes,sha256));
        }
        ReviewBookChecks.verifyManifestEntries(zip,archiveEntries,MANIFEST,items);
    }

    private static JSONObject json(ZipFile zip,String key) throws Exception {
        try(InputStream in=ReviewBookChecks.openEntry(zip,key)){
            byte[] bytes=ReviewBookChecks.readBoundedBytes(in,ReviewBookChecks.MAX_METADATA_BYTES);
            return new JSONObject(new String(bytes,StandardCharsets.UTF_8));
        }
    }

    private static JSONObject chapter(ReviewBookChecks.BoundedInputStream bounded) throws Exception {
        XmlPullParser xml=Xml.newPullParser();
        try { xml.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL,false); } catch(Exception ignored) { }
        xml.setInput(bounded,"UTF-8");
        StringBuilder text=new StringBuilder();
        JSONObject section=new JSONObject();
        JSONArray pictures=new JSONArray();
        boolean body=false;
        int event=xml.getEventType();
        while(event!=XmlPullParser.END_DOCUMENT){
            String tag=xml.getName();
            if(event==XmlPullParser.START_TAG){
                if("body".equals(tag)) body=true;
                if("h1".equals(tag)) section.put("title",readElementText(xml).trim());
                if("img".equals(tag)){
                    String src=xml.getAttributeValue(null,"src");
                    if(src!=null && ReviewBookChecks.isSafeEntryPath("OEBPS/"+src)){
                        pictures.put(new JSONObject()
                                .put("src","OEBPS/"+src)
                                .put("caption",xml.getAttributeValue(null,"alt")));
                    }
                }
                if("a".equals(tag) && body){
                    String href=xml.getAttributeValue(null,"href");
                    if(href!=null) ReviewBookChecks.appendBounded(text,href+" ",ReviewBookChecks.MAX_CHAPTER_CHARS);
                }
                if("figcaption".equals(tag)) readElementText(xml);
                if("br".equals(tag) && body) ReviewBookChecks.appendBounded(text,"\n",ReviewBookChecks.MAX_CHAPTER_CHARS);
            } else if(event==XmlPullParser.TEXT && body) {
                ReviewBookChecks.appendBounded(text,xml.getText(),ReviewBookChecks.MAX_CHAPTER_CHARS);
            } else if(event==XmlPullParser.END_TAG && body && ("p".equals(tag)||"li".equals(tag))) {
                ReviewBookChecks.appendBounded(text,"\n\n",ReviewBookChecks.MAX_CHAPTER_CHARS);
            }
            if(xml.getEventType()==XmlPullParser.END_DOCUMENT) break;
            event=xml.next();
        }
        return section.put("text",text.toString().trim()).put("pictures",pictures);
    }

    private static String readElementText(XmlPullParser xml) throws Exception {
        StringBuilder out=new StringBuilder();
        int depth=1;
        while(depth>0){
            int event=xml.next();
            if(event==XmlPullParser.END_DOCUMENT) break;
            if(event==XmlPullParser.START_TAG){
                depth++;
                if("br".equals(xml.getName())) ReviewBookChecks.appendBounded(out,"\n",ReviewBookChecks.MAX_CHAPTER_CHARS);
            } else if(event==XmlPullParser.END_TAG){
                depth--;
            } else if(event==XmlPullParser.TEXT){
                ReviewBookChecks.appendBounded(out,xml.getText(),ReviewBookChecks.MAX_CHAPTER_CHARS);
            }
        }
        return out.toString();
    }

    Bitmap image(String path) throws IOException {
        if(!ReviewBookChecks.isSafeEntryPath(path)) return null;
        BitmapFactory.Options bounds=new BitmapFactory.Options();
        bounds.inJustDecodeBounds=true;
        if(!decodeImageEntry(path,bounds,null)) return null;
        if(bounds.outWidth<=0 || bounds.outHeight<=0) return null;
        if(bounds.outWidth>ReviewBookChecks.MAX_RAW_IMAGE_DIMENSION
                || bounds.outHeight>ReviewBookChecks.MAX_RAW_IMAGE_DIMENSION){
            throw new IOException("Image dimensions exceed safe limit");
        }
        BitmapFactory.Options options=new BitmapFactory.Options();
        options.inSampleSize=ReviewBookChecks.calculateInSampleSize(
                bounds.outWidth,bounds.outHeight,ReviewBookChecks.MAX_IMAGE_DIMENSION);
        try {
            Bitmap[] decoded=new Bitmap[1];
            decodeImageEntry(path,options,decoded);
            return decoded[0];
        } catch(OutOfMemoryError e) {
            throw new IOException("Insufficient memory to decode illustration",e);
        }
    }

    private boolean decodeImageEntry(String path, BitmapFactory.Options options, Bitmap[] outBitmap)
            throws IOException {
        try(ZipFile zip=new ZipFile(archive)){
            if(COVER.equals(path)){
                if(zip.getEntry(COVER)==null) return false;
                try(InputStream raw=ReviewBookChecks.openEntry(zip,COVER);
                    InputStream bounded=new ReviewBookChecks.BoundedInputStream(raw,ReviewBookChecks.MAX_IMAGE_BYTES,true)){
                    Bitmap decoded=BitmapFactory.decodeStream(bounded,null,options);
                    if(outBitmap!=null) outBitmap[0]=decoded;
                    return true;
                }
            }
            if(zip.getEntry(EPUB)==null) return false;
            int epubEntries=0;
            long totalEpubBytes=0;
            byte[] drainBuf=new byte[16*1024];
            try(InputStream epubRaw=ReviewBookChecks.openEntry(zip,EPUB);
                InputStream epubLimit=new ReviewBookChecks.BoundedInputStream(epubRaw,ReviewBookChecks.MAX_EPUB_BYTES,true);
                ZipInputStream epub=new ZipInputStream(epubLimit)){
                ZipEntry entry;
                while((entry=epub.getNextEntry())!=null){
                    if(++epubEntries>ReviewBookChecks.MAX_EPUB_ENTRIES)
                        throw new IOException("EPUB contains too many entries");
                    if(!ReviewBookChecks.isSafeEntryPath(entry.getName()))
                        throw new IOException("Unsafe EPUB entry path");
                    long remainingTotal=ReviewBookChecks.MAX_TOTAL_UNCOMPRESSED_BYTES-totalEpubBytes;
                    if(path.equals(entry.getName())){
                        InputStream bounded=new ReviewBookChecks.BoundedInputStream(
                                epub,Math.min(ReviewBookChecks.MAX_IMAGE_BYTES,remainingTotal),false);
                        Bitmap decoded=BitmapFactory.decodeStream(bounded,null,options);
                        if(outBitmap!=null) outBitmap[0]=decoded;
                        return true;
                    }
                    totalEpubBytes+=ReviewBookChecks.drainEntryBounded(
                            epub,ReviewBookChecks.MAX_EPUB_ENTRY_BYTES,remainingTotal,drainBuf);
                }
            }
        }
        return false;
    }
}
