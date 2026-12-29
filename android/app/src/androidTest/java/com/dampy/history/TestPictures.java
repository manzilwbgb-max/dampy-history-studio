package com.dampy.history;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Hands out invented pictures the way Android's photo picker does: the file is made when its address is first
 * opened, and its size and change time move for a moment after that. The path says what to make:
 * /jpg/{width}/{name}, /svg-too-large/0/{name}, /backup-too-large/0/{name} or /unreadable/0/{name}.
 */
public final class TestPictures extends ContentProvider {
    static final String ROOT = "content://com.dampy.history.test.pictures/";
    static final long MOVING_MS = 300;
    private final Map<String, Long> firstOpened = new HashMap<>();

    @Override public boolean onCreate() { return true; }

    @Override public synchronized ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        String kind = uri.getPathSegments().get(0);
        if ("unreadable".equals(kind)) throw new FileNotFoundException("Invented failure");
        File file = new File(getContext().getCacheDir(), uri.getPath().replace('/', '_'));
        Long first = firstOpened.get(file.getName());
        long now = SystemClock.elapsedRealtime();
        if (first == null) {
            firstOpened.put(file.getName(), first = now);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(content(kind, Integer.parseInt(uri.getPathSegments().get(1))));
            } catch (IOException e) {
                throw new FileNotFoundException(e.getMessage());
            }
        }
        // A second later for each millisecond, so two openings while it moves never look alike.
        long moved = Math.min(MOVING_MS, now - first);
        if (!file.setLastModified(1_700_000_000_000L + moved * 1000)) throw new FileNotFoundException("No change time");
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    private static byte[] content(String kind, int width) {
        if ("jpg".equals(kind)) {
            Bitmap picture = Bitmap.createBitmap(width, 200, Bitmap.Config.ARGB_8888);
            picture.eraseColor(Color.rgb(width % 256, 90, 140));
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            picture.compress(Bitmap.CompressFormat.JPEG, 90, out);
            return out.toByteArray();
        }
        if ("svg-too-large".equals(kind)) {
            // The two sizes of the real map that ran out of memory. Only the picture headers are here.
            return ("<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"1200\" height=\"1200\">"
                    + "<image width=\"600\" height=\"600\" xlink:href=\"" + pngHeader(9712, 9933) + "\"/>"
                    + "<image width=\"600\" height=\"600\" xlink:href=\"" + pngHeader(14043, 9933) + "\"/></svg>")
                    .getBytes(StandardCharsets.UTF_8);
        }
        return ("{\"kind\":\"dampy-workspace-backup\",\"version\":2,\"keys\":{},\"draft\":{\"cover\":\""
                + pngHeader(14043, 9933) + "\",\"aplusAssets\":[]}}").getBytes(StandardCharsets.UTF_8);
    }

    private static String pngHeader(int width, int height) {
        ByteBuffer png = ByteBuffer.allocate(33);
        png.put(new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82});
        png.putInt(width).putInt(height).put((byte) 8).put((byte) 6);
        return "data:image/png;base64," + Base64.encodeToString(png.array(), Base64.NO_WRAP);
    }

    @Override public String getType(Uri uri) {
        String kind = uri.getPathSegments().get(0);
        return kind.startsWith("svg") ? "image/svg+xml" : kind.startsWith("backup") ? "application/json" : "image/jpeg";
    }

    @Override public Cursor query(Uri uri, String[] columns, String where, String[] args, String order) {
        MatrixCursor answer = new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME});
        answer.addRow(new Object[]{uri.getLastPathSegment()});
        return answer;
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String where, String[] args) { throw new UnsupportedOperationException(); }
}
