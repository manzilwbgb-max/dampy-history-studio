"""DAMPY baseline security checks. Not a full penetration test."""
from pathlib import Path
from html.parser import HTMLParser
import posixpath
import re
import xml.etree.ElementTree as ET


def strip_java_comments(source: str) -> str:
    """Remove Java // and /* */ comments while preserving string and char literals."""
    out = []
    i = 0
    n = len(source)
    state = "code"
    while i < n:
        ch = source[i]
        nxt = source[i + 1] if i + 1 < n else ""
        if state == "code":
            if source.startswith('"""', i):
                out.append('"""')
                i += 3
                state = "textblock"
            elif ch == '"':
                out.append(ch)
                i += 1
                state = "string"
            elif ch == "'":
                out.append(ch)
                i += 1
                state = "char"
            elif ch == "/" and nxt == "/":
                i += 2
                state = "line_comment"
            elif ch == "/" and nxt == "*":
                out.append(" ")
                i += 2
                state = "block_comment"
            else:
                out.append(ch)
                i += 1
        elif state == "line_comment":
            if ch == "\n":
                out.append("\n")
                state = "code"
            i += 1
        elif state == "block_comment":
            if ch == "*" and nxt == "/":
                i += 2
                state = "code"
            else:
                if ch == "\n":
                    out.append("\n")
                i += 1
        elif state == "textblock":
            if ch == "\\" and i + 1 < n:
                out.append(source[i : i + 2])
                i += 2
            elif source.startswith('"""', i):
                out.append('"""')
                i += 3
                state = "code"
            else:
                out.append(ch)
                i += 1
        elif state == "string":
            if ch == "\\" and i + 1 < n:
                out.append(source[i : i + 2])
                i += 2
            else:
                out.append(ch)
                if ch == '"':
                    state = "code"
                i += 1
        elif state == "char":
            if ch == "\\" and i + 1 < n:
                out.append(source[i : i + 2])
                i += 2
            else:
                out.append(ch)
                if ch == "'":
                    state = "code"
                i += 1
    return "".join(out)


root = Path(__file__).resolve().parents[2]
html = (root / "index.html").read_text()
java = strip_java_comments((root / "android/app/src/main/java/com/dampy/history/MainActivity.java").read_text())
review_java = strip_java_comments((root / "android/app/src/main/java/com/dampy/history/ReviewBook.java").read_text())
checks_java = strip_java_comments((root / "android/app/src/main/java/com/dampy/history/ReviewBookChecks.java").read_text())
security_java = strip_java_comments((root / "android/app/src/main/java/com/dampy/history/DampySecurityManager.java").read_text())
mp4_java = strip_java_comments((root / "android/app/src/main/java/com/dampy/history/DampyMp4Encoder.java").read_text())
narration_java = strip_java_comments((root / "android/app/src/main/java/com/dampy/history/DampyNarrationEngine.java").read_text())
manifest = ET.parse(root / "android/app/src/main/AndroidManifest.xml").getroot()
ns = "{http://schemas.android.com/apk/res/android}"
app = manifest.find("application")
assert app.get(ns + "allowBackup") == "false", "App backup enabled"
assert app.get(ns + "usesCleartextTraffic") == "false", "Cleartext traffic not blocked"
# USE_BIOMETRIC is a normal (non-dangerous) permission for opt-in API 28+ BiometricPrompt unlock.
assert {p.get(ns + "name") for p in manifest.findall("uses-permission")} == {
    "android.permission.INTERNET",
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.USE_BIOMETRIC",
}, "Unexpected permissions"
sdk23_perms = {p.get(ns + "name") for p in manifest.findall("uses-permission-sdk-23")}
assert not sdk23_perms, f"Unexpected uses-permission-sdk-23: {sdk23_perms}"


class Check(HTMLParser):
    def __init__(self):
        super().__init__()
        self.csp = ""

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "meta" and a.get("http-equiv", "").lower() == "content-security-policy":
            self.csp = a.get("content", "")
        if tag == "script" and "src" in a:
            src = a["src"]
            assert "\\" not in src and not src.startswith("/"), "Non-bundled script"
            norm = posixpath.normpath(src)
            assert norm.startswith("vendor/") and ".." not in norm.split("/"), "Non-bundled script"
        assert tag not in {"iframe", "object", "embed"}, "Embedded frame or object"


check = Check()
check.feed(html)
directives = {}
for item in check.csp.split(";"):
    parts = item.strip().split()
    if not parts:
        continue
    name = parts[0].lower()
    assert name not in directives, f"Duplicate CSP directive: {name}"
    directives[name] = parts[1:]
assert directives.get("frame-src") == ["'none'"]
assert directives.get("object-src") == ["'none'"]
assert directives.get("base-uri") == ["'none'"]
assert directives.get("form-action") == ["'none'"]
assert set(directives.get("connect-src", [])) == {"'self'", "https://www.googleapis.com", "https://openlibrary.org", "https://en.wikipedia.org", "https://wikimedia.org"}
assert set(directives.get("script-src", [])) == {"'self'", "'unsafe-inline'"}
for expected in ('setAllowFileAccess(false)', 'setAllowContentAccess(false)', 'setAllowFileAccessFromFileURLs(false)', 'setAllowUniversalAccessFromFileURLs(false)', 'MIXED_CONTENT_NEVER_ALLOW', 'uri.getUserInfo() == null', 'uri.getPort() == 443', '!request.isForMainFrame()', 'MAX_EXPORT_BYTES', 'setWebContentsDebuggingEnabled(debuggable)', 'EXTRA_MIME_TYPES', 'SecurityException', 'setUnsavedEdits'):
    assert expected in java, "Missing native protection: " + expected
zip_entry_re = re.compile(r"\bzip\s*\.\s*getInputStream\s*\(\s*zip\s*\.\s*getEntry\s*\(")
assert not zip_entry_re.search(java), "Unchecked zip.getEntry in MainActivity"
assert not zip_entry_re.search(review_java), "Unchecked zip.getEntry in ReviewBook"
for expected in ('verifyManifest', 'calculateInSampleSize', 'readElementText', 'BoundedInputStream', 'replaceFileAtomically', 'openEntry', 'drainEntryBounded'):
    assert expected in review_java, "Missing ReviewBook hardening: " + expected
for expected in ('isSafeEntryPath', 'verifyManifestEntries', 'MAX_ZIP_ENTRIES', 'MAX_ARCHIVE_BYTES', 'MAX_CHAPTER_BYTES', 'MAX_IMAGE_BYTES', 'getFD().sync()', 'drainEntryBounded'):
    assert expected in checks_java, "Missing ReviewBookChecks hardening: " + expected
for expected in ('AndroidKeyStore', 'AES/GCM/NoPadding', 'PBKDF2WithHmacSHA256', 'MessageDigest.isEqual', 'FLAG_SECURE', 'MAX_ATTEMPTS_BEFORE_LOCK'):
    assert expected in security_java, "Missing DampySecurityManager hardening: " + expected
for expected in ('MediaCodec', 'MediaMuxer', 'verifyFtypBox', 'sha256File', 'resolveSafeDimensions', 'sanitizeAssetId', 'remuxAudioVideo'):
    assert expected in mp4_java, "Missing DampyMp4Encoder invariant: " + expected
for expected in ('audio/mp4a-latm', 'isNetworkConnectionRequired', 'KEY_FEATURE_NETWORK_SYNTHESIS', 'ambient-cue-bed'):
    assert expected in narration_java, "Missing DampyNarrationEngine offline-audio invariant: " + expected
for removed in ('spaApprove', 'view-publish', 'Smart Publishing Assistant'):
    assert removed not in html, "Unsupported assistant present"
print("PASS: manifest, permissions, bundled scripts, CSP, origin, file-export, picker, keystore/MP4, and archive-hardening baseline.")
print("LIMITATION: inline scripts remain permitted; independent penetration testing and production release signing are not established.")
