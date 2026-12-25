"""DAMPY baseline security checks. Not a full penetration test."""
from pathlib import Path
from html.parser import HTMLParser
import re
import xml.etree.ElementTree as ET

root=Path(__file__).resolve().parents[2]
html=(root/"index.html").read_text()
java=(root/"android/app/src/main/java/com/dampy/history/MainActivity.java").read_text()
review_java=(root/"android/app/src/main/java/com/dampy/history/ReviewBook.java").read_text()
checks_java=(root/"android/app/src/main/java/com/dampy/history/ReviewBookChecks.java").read_text()
manifest=ET.parse(root/"android/app/src/main/AndroidManifest.xml").getroot()
ns="{http://schemas.android.com/apk/res/android}"
app=manifest.find("application")
assert app.get(ns+"allowBackup")=="false", "App backup enabled"
assert app.get(ns+"usesCleartextTraffic")=="false", "Cleartext traffic not blocked"
assert {p.get(ns+"name") for p in manifest.findall("uses-permission")}=={"android.permission.INTERNET"}, "Unexpected permissions"
class Check(HTMLParser):
    def __init__(self):
        super().__init__()
        self.csp=""
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=="meta" and a.get("http-equiv","").lower()=="content-security-policy": self.csp=a.get("content","")
        if tag=="script" and "src" in a:
            assert a["src"].startswith("vendor/"), "Non-bundled script"
        assert tag not in {"iframe","object","embed"}, "Embedded frame or object"
check=Check()
check.feed(html)
directives={item.strip().split()[0]:item.strip().split()[1:] for item in check.csp.split(";") if item.strip()}
assert directives.get("frame-src")==["'none'"]
assert directives.get("object-src")==["'none'"]
assert directives.get("base-uri")==["'none'"]
assert directives.get("form-action")==["'none'"]
assert set(directives.get("connect-src",[]))=={"'self'","https://www.googleapis.com","https://openlibrary.org"}
assert set(directives.get("script-src",[]))=={"'self'","'unsafe-inline'"}
for expected in ('setAllowFileAccess(false)','setAllowContentAccess(false)','setAllowFileAccessFromFileURLs(false)','setAllowUniversalAccessFromFileURLs(false)','MIXED_CONTENT_NEVER_ALLOW','uri.getUserInfo() == null','uri.getPort() == 443','!request.isForMainFrame()','MAX_EXPORT_BYTES','setWebContentsDebuggingEnabled(debuggable)','EXTRA_MIME_TYPES','SecurityException','setUnsavedEdits'):
    assert expected in java, "Missing native protection: "+expected
assert 'zip.getInputStream(zip.getEntry(' not in java, "Unchecked zip.getEntry in MainActivity"
assert 'zip.getInputStream(zip.getEntry(' not in review_java, "Unchecked zip.getEntry in ReviewBook"
for expected in ('verifyManifest','calculateInSampleSize','readElementText','BoundedInputStream','replaceFileAtomically','openEntry'):
    assert expected in review_java, "Missing ReviewBook hardening: "+expected
for expected in ('isSafeEntryPath','verifyManifestEntries','MAX_ZIP_ENTRIES','MAX_ARCHIVE_BYTES','MAX_CHAPTER_BYTES','MAX_IMAGE_BYTES','getFD().sync()'):
    assert expected in checks_java, "Missing ReviewBookChecks hardening: "+expected
for removed in ('spaApprove','view-publish','Smart Publishing Assistant'):
    assert removed not in html, "Unsupported assistant present"
print("PASS: manifest, permissions, bundled scripts, CSP, origin, file-export, picker, and archive-hardening baseline.")
print("LIMITATION: inline scripts remain permitted; independent penetration testing and production release signing are not established.")
