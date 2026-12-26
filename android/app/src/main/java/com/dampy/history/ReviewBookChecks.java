package com.dampy.history;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/** Pure-Java bounds, manifest, downsampling, and atomic-copy helpers for ReviewBook. */
final class ReviewBookChecks {
    static final int MAX_ZIP_ENTRIES = 1024;
    static final long MAX_ARCHIVE_BYTES = 128L * 1024 * 1024;
    static final long MAX_TOTAL_UNCOMPRESSED_BYTES = 256L * 1024 * 1024;
    static final int MAX_METADATA_BYTES = 2 * 1024 * 1024;
    static final int MAX_CHAPTER_BYTES = 4 * 1024 * 1024;
    static final int MAX_CHAPTER_CHARS = 2 * 1024 * 1024;
    static final int MAX_TOTAL_CHAPTER_CHARS = 16 * 1024 * 1024;
    static final long MAX_EPUB_BYTES = 128L * 1024 * 1024;
    static final int MAX_EPUB_ENTRIES = 1024;
    static final int MAX_IMAGE_BYTES = 32 * 1024 * 1024;
    static final long MAX_EPUB_ENTRY_BYTES = MAX_IMAGE_BYTES;
    static final int MAX_IMAGE_DIMENSION = 2048;
    static final int MAX_RAW_IMAGE_DIMENSION = 16384;

    private ReviewBookChecks() {}

    static final class ManifestEntry {
        final String path;
        final long bytes;
        final String sha256;

        ManifestEntry(String path, long bytes, String sha256) {
            this.path = path;
            this.bytes = bytes;
            this.sha256 = sha256;
        }
    }

    static final class BoundedInputStream extends FilterInputStream {
        private final long maxBytes;
        private final boolean closeUnderlying;
        private long readCount;

        BoundedInputStream(InputStream in, long maxBytes, boolean closeUnderlying) {
            super(in);
            this.maxBytes = maxBytes;
            this.closeUnderlying = closeUnderlying;
        }

        long getBytesRead() {
            return readCount;
        }

        @Override
        public int read() throws IOException {
            int value = super.read();
            if (value != -1) account(1);
            return value;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (b == null) throw new NullPointerException();
            if (off < 0 || len < 0 || len > b.length - off) {
                throw new IndexOutOfBoundsException();
            }
            if (len == 0) return 0;
            long remaining = maxBytes - readCount;
            int toRead = remaining >= len ? len : (int) Math.min(len, remaining + 1L);
            int count = super.read(b, off, toRead);
            if (count > 0) account(count);
            return count;
        }

        @Override
        public long skip(long n) throws IOException {
            if (n <= 0) return 0;
            long remaining = maxBytes - readCount;
            long toSkip = remaining >= n
                    ? n
                    : (remaining == Long.MAX_VALUE ? Long.MAX_VALUE : Math.min(n, remaining + 1L));
            long skipped = super.skip(toSkip);
            if (skipped > 0) account(skipped);
            return skipped;
        }

        @Override
        public boolean markSupported() {
            return false;
        }

        @Override
        public synchronized void mark(int readlimit) {
            // mark/reset not supported.
        }

        @Override
        public synchronized void reset() throws IOException {
            throw new IOException("mark/reset not supported");
        }

        @Override
        public void close() throws IOException {
            if (closeUnderlying) super.close();
        }

        private void account(long delta) throws IOException {
            if (delta > maxBytes - readCount) {
                throw new IOException("Archive entry exceeds safe size limit (" + maxBytes + " bytes)");
            }
            readCount += delta;
        }
    }

    /**
     * Validates an archive entry path. Flat file entries only are supported; directory entries
     * ending in {@code /} are rejected (matching {@code index.html}'s {@code createZipBlob}).
     */
    static boolean isSafeEntryPath(String path) {
        if (path == null || path.isEmpty() || path.startsWith("/") || path.indexOf('\\') >= 0) {
            return false;
        }
        for (int i = 0; i < path.length(); i++) {
            char c = path.charAt(i);
            if (c < 0x20 || (c >= 0x7f && c <= 0x9f)
                    || c == '\u200e' || c == '\u200f'
                    || (c >= '\u202a' && c <= '\u202e')
                    || (c >= '\u2066' && c <= '\u2069')) {
                return false;
            }
        }
        String[] parts = path.split("/", -1);
        for (String part : parts) {
            if (part.isEmpty() || ".".equals(part) || "..".equals(part)) return false;
        }
        return true;
    }

    /**
     * Drains unread bytes of the current ZIP entry using a bounded loop so advancing a
     * {@code ZipInputStream} cannot silently decompress an unbounded bomb.
     */
    static long drainEntryBounded(InputStream in, long maxEntryBytes, long remainingTotalBytes,
                                  byte[] buffer) throws IOException {
        if (in == null) throw new IOException("Missing input stream");
        long maxAllowed = Math.min(maxEntryBytes, remainingTotalBytes);
        if (maxAllowed < 0) {
            throw new IOException("EPUB uncompressed content exceeds safe limit");
        }
        byte[] buf = (buffer != null && buffer.length > 0) ? buffer : new byte[16 * 1024];
        long drained = 0;
        while (true) {
            long remaining = maxAllowed - drained;
            int toRead = remaining >= buf.length ? buf.length : (int) Math.min(buf.length, remaining + 1L);
            int count = in.read(buf, 0, toRead);
            if (count == -1) break;
            if (count > remaining) {
                if (maxEntryBytes <= remainingTotalBytes) {
                    throw new IOException("EPUB entry exceeds safe size limit (" + maxEntryBytes + " bytes)");
                }
                throw new IOException("EPUB uncompressed content exceeds safe limit");
            }
            drained += count;
        }
        return drained;
    }

    static int calculateInSampleSize(int width, int height, int maxDimension) {
        if (width <= 0 || height <= 0 || maxDimension <= 0) return 1;
        int sample = 1;
        int largest = Math.max(width, height);
        while ((largest / sample) > maxDimension) {
            if (sample > Integer.MAX_VALUE / 2) break;
            sample *= 2;
        }
        return sample;
    }

    static boolean isValidSha256Hex(String value) {
        if (value == null || value.length() != 64) return false;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            boolean hex = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
            if (!hex) return false;
        }
        return true;
    }

    static byte[] readBoundedBytes(InputStream in, int maxBytes) throws IOException {
        if (in == null) throw new IOException("Missing input stream");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int len;
        while ((len = in.read(buf)) != -1) {
            if (len > maxBytes - out.size()) {
                throw new IOException("Archive entry exceeds safe size limit (" + maxBytes + " bytes)");
            }
            out.write(buf, 0, len);
        }
        return out.toByteArray();
    }

    static InputStream openEntry(ZipFile zip, String name) throws IOException {
        ZipEntry entry = zip.getEntry(name);
        if (entry == null) throw new IOException("Missing archive entry: " + name);
        InputStream stream = zip.getInputStream(entry);
        if (stream == null) throw new IOException("Unreadable archive entry: " + name);
        return stream;
    }

    /**
     * Validates archive entry count, path safety (flat file entries only), and uniqueness
     * (exact and NFC lowercase-folded to match {@code index.html}'s {@code addStoryPath}).
     */
    static Set<String> validateArchiveStructure(ZipFile zip) throws IOException {
        Set<String> names = new HashSet<>();
        Set<String> foldedNames = new HashSet<>();
        Enumeration<? extends ZipEntry> entries = zip.entries();
        while (entries.hasMoreElements()) {
            ZipEntry entry = entries.nextElement();
            if (names.size() >= MAX_ZIP_ENTRIES) {
                throw new IOException("Archive contains too many entries");
            }
            String name = entry.getName();
            if (!isSafeEntryPath(name)) {
                throw new IOException("Unsafe archive entry path");
            }
            String folded = Normalizer.normalize(name, Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
            if (!names.add(name) || !foldedNames.add(folded)) {
                throw new IOException("Duplicate archive entry: " + name);
            }
        }
        return names;
    }

    static void verifyManifestEntries(ZipFile zip, Set<String> archiveEntries, String manifestPath,
                                      List<ManifestEntry> entries) throws IOException {
        if (zip == null || archiveEntries == null || entries == null) {
            throw new IOException("Missing manifest verification inputs");
        }
        if (manifestPath == null || !isSafeEntryPath(manifestPath)) {
            throw new IOException("Unsafe manifest path");
        }
        if (entries.size() > MAX_ZIP_ENTRIES) {
            throw new IOException("Manifest contains too many entries");
        }
        Set<String> seen = new HashSet<>();
        long totalBytes = 0;
        byte[] buf = new byte[64 * 1024];
        for (ManifestEntry item : entries) {
            if (item == null) {
                throw new IOException("Null manifest entry");
            }
            if (!isSafeEntryPath(item.path)) {
                throw new IOException("Unsafe manifest path");
            }
            if (manifestPath.equals(item.path)) {
                throw new IOException("Manifest must not list itself");
            }
            if (!seen.add(item.path)) {
                throw new IOException("Duplicate manifest entry: " + item.path);
            }
            if (item.bytes < 0 || item.bytes > MAX_ARCHIVE_BYTES) {
                throw new IOException("Invalid manifest size for " + item.path);
            }
            if (!isValidSha256Hex(item.sha256)) {
                throw new IOException("Invalid manifest hash for " + item.path);
            }
            MessageDigest digest = newSha256();
            long actualBytes = 0;
            try (InputStream raw = openEntry(zip, item.path);
                 DigestInputStream in = new DigestInputStream(raw, digest)) {
                int len;
                while ((len = in.read(buf)) != -1) {
                    if (len > item.bytes - actualBytes) {
                        throw new IOException("Manifest byte count mismatch for " + item.path);
                    }
                    if (len > MAX_ARCHIVE_BYTES - actualBytes) {
                        throw new IOException("Archive entry exceeds safe size limit: " + item.path);
                    }
                    if (len > MAX_TOTAL_UNCOMPRESSED_BYTES - totalBytes) {
                        throw new IOException("Archive uncompressed content exceeds safe limit");
                    }
                    actualBytes += len;
                    totalBytes += len;
                }
            }
            if (actualBytes != item.bytes) {
                throw new IOException("Manifest byte count mismatch for " + item.path);
            }
            String actualHash = toHex(digest.digest());
            if (!actualHash.equals(item.sha256.toLowerCase(Locale.ROOT))) {
                throw new IOException("Manifest SHA-256 mismatch for " + item.path);
            }
        }
        Set<String> expected = new HashSet<>(archiveEntries);
        expected.remove(manifestPath);
        if (!expected.equals(seen)) {
            throw new IOException("Archive entries do not match FILE_MANIFEST.json");
        }
    }

    static boolean replaceFileAtomically(File source, File target) {
        if (source == null || target == null || !source.isFile() || target.isDirectory()) return false;
        File parent = target.getAbsoluteFile().getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) return false;
        File temp = null;
        File backup = null;
        boolean restored = false;
        try {
            temp = File.createTempFile(".dampy-replace-", ".tmp", parent);
            long copied = 0;
            byte[] buf = new byte[64 * 1024];
            try (FileInputStream in = new FileInputStream(source);
                 FileOutputStream out = new FileOutputStream(temp)) {
                int len;
                while ((len = in.read(buf)) != -1) {
                    if (len > MAX_ARCHIVE_BYTES - copied) {
                        throw new IOException("Source file exceeds archive size limit");
                    }
                    out.write(buf, 0, len);
                    copied += len;
                }
                out.flush();
                out.getFD().sync();
            }
            if (temp.renameTo(target)) {
                temp = null;
                return true;
            }
            if (target.isDirectory()) {
                return false;
            }
            if (target.exists()) {
                backup = File.createTempFile(".dampy-backup-", ".tmp", parent);
                if (!backup.delete() || target.isDirectory() || !target.renameTo(backup)) {
                    return false;
                }
            }
            if (temp.renameTo(target)) {
                temp = null;
                if (backup != null && backup.exists() && !backup.delete()) {
                    // Do not report clean success if backup cleanup failed (e.g. concurrent directory swap).
                    return false;
                }
                return true;
            }
            if (backup != null && backup.exists()) {
                restored = backup.renameTo(target);
            }
            return false;
        } catch (IOException ex) {
            if (backup != null && backup.exists() && !target.exists() && !restored) {
                //noinspection ResultOfMethodCallIgnored
                backup.renameTo(target);
            }
            return false;
        } finally {
            if (temp != null && temp.exists()) {
                //noinspection ResultOfMethodCallIgnored
                temp.delete();
            }
        }
    }

    static MessageDigest newSha256() throws IOException {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException("SHA-256 unavailable", e);
        }
    }

    static String toHex(byte[] bytes) {
        char[] hex = "0123456789abcdef".toCharArray();
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xff;
            out[i * 2] = hex[v >>> 4];
            out[i * 2 + 1] = hex[v & 0x0f];
        }
        return new String(out);
    }

    static void appendBounded(StringBuilder target, String chunk, int maxChars) throws IOException {
        if (chunk == null || chunk.isEmpty()) return;
        if (chunk.length() > maxChars - target.length()) {
            throw new IOException("Chapter text exceeds safe size limit");
        }
        target.append(chunk);
    }
}
