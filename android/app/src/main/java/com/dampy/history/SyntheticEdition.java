package com.dampy.history;

import android.graphics.Paint;
import android.graphics.pdf.PdfDocument;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Offline format fixture for an empty library. No private publication assets in the APK. */
final class SyntheticEdition {
    private static final String TITLE = "The Test Harbour";
    private static final String[] HEADINGS = {"The survey", "The beacon"};
    private static final String[] PARAGRAPHS = {
        "A surveyor drew a quiet harbour on a test chart. The first mark was a circle.",
        "The second mark was a triangle. The surveyor used it to mark a beacon."
    };

    static void write(ZipOutputStream out) throws IOException {
        add(out, ReviewBook.METADATA, "{\"title\":\""+TITLE+"\",\"author\":\"DAMPY\","
                +"\"description\":\"Synthetic reading and file-save sample. Your last complete story ZIP replaces this example on this device.\","
                +"\"keywords\":[\"harbour survey\",\"chart symbols\"]}");
        add(out, "PACKAGE_REVIEW.json", "{\"status\":\"SYNTHETIC_TEST_ONLY\",\"print\":{\"pdfPages\":2}}");
        add(out, ReviewBook.EPUB, epub());
        ByteArrayOutputStream pdf = new ByteArrayOutputStream();
        PdfDocument document = new PdfDocument();
        try {
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            for (int i=0; i<HEADINGS.length; i++) {
                PdfDocument.Page page = document.startPage(new PdfDocument.PageInfo.Builder(432,648,i+1).create());
                paint.setTextSize(11);
                page.getCanvas().drawText(TITLE+"   /   DAMPY   /   SYNTHETIC SAMPLE",42,54,paint);
                paint.setTextSize(22);
                page.getCanvas().drawText(HEADINGS[i],42,128,paint);
                paint.setTextSize(14);
                int y=175;
                for (String line : PARAGRAPHS[i].split("(?<=\\.) ")) {
                    page.getCanvas().drawText(line,42,y,paint);
                    y+=24;
                }
                document.finishPage(page);
            }
            document.writeTo(pdf);
        } finally {
            document.close();
        }
        add(out, ReviewBook.INTERIOR, pdf.toByteArray());
    }

    private static byte[] epub() throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            byte[] mime = "application/epub+zip".getBytes(StandardCharsets.US_ASCII);
            CRC32 crc = new CRC32();
            crc.update(mime);
            ZipEntry entry = new ZipEntry("mimetype");
            entry.setMethod(ZipEntry.STORED);
            entry.setSize(mime.length);
            entry.setCompressedSize(mime.length);
            entry.setCrc(crc.getValue());
            zip.putNextEntry(entry);
            zip.write(mime);
            zip.closeEntry();
            add(zip,"META-INF/container.xml","<container version='1.0' xmlns='urn:oasis:names:tc:opendocument:xmlns:container'>"
                    +"<rootfiles><rootfile full-path='OEBPS/content.opf' media-type='application/oebps-package+xml'/></rootfiles></container>");
            String html="<html xmlns='http://www.w3.org/1999/xhtml' xmlns:epub='http://www.idpf.org/2007/ops' xml:lang='en'><head><title>";
            StringBuilder items=new StringBuilder(), spine=new StringBuilder(), links=new StringBuilder();
            for(int i=0;i<HEADINGS.length;i++) {
                String path="chapter0"+(i+1)+".xhtml";
                items.append("<item id='c"+i+"' href='"+path+"' media-type='application/xhtml+xml'/>");
                spine.append("<itemref idref='c"+i+"'/>");
                links.append("<li><a href='"+path+"'>"+HEADINGS[i]+"</a></li>");
                add(zip,"OEBPS/"+path,html+HEADINGS[i]+"</title></head><body><h1>"+HEADINGS[i]+"</h1><p>"
                        +PARAGRAPHS[i]+"</p></body></html>");
            }
            add(zip,"OEBPS/nav.xhtml",html+"Contents</title></head><body><nav epub:type='toc'><h1>Contents</h1><ol>"
                    +links+"</ol></nav></body></html>");
            add(zip,"OEBPS/content.opf","<package xmlns='http://www.idpf.org/2007/opf' version='3.0' unique-identifier='id'>"
                    +"<metadata xmlns:dc='http://purl.org/dc/elements/1.1/'><dc:identifier id='id'>urn:dampy:synthetic-review</dc:identifier>"
                    +"<dc:title>"+TITLE+"</dc:title><dc:language>en</dc:language><dc:creator>DAMPY</dc:creator>"
                    +"<meta property='dcterms:modified'>2026-01-01T00:00:00Z</meta></metadata>"
                    +"<manifest><item id='nav' href='nav.xhtml' properties='nav' media-type='application/xhtml+xml'/>"
                    +items+"</manifest><spine>"+spine+"</spine></package>");
        }
        return bytes.toByteArray();
    }

    private static void add(ZipOutputStream zip,String path,String text) throws IOException {
        add(zip,path,text.getBytes(StandardCharsets.UTF_8));
    }
    private static void add(ZipOutputStream zip,String path,byte[] bytes) throws IOException {
        zip.putNextEntry(new ZipEntry(path));
        zip.write(bytes);
        zip.closeEntry();
    }
}
