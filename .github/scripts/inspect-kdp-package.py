import hashlib, json, zipfile, pathlib, re, xml.etree.ElementTree as ET

root = pathlib.Path("qa-output")
archive = root / "sample-kdp-package.zip"
assert archive.exists(), "Sample ZIP was not created"
with zipfile.ZipFile(archive) as z:
    bad = z.testzip()
    assert bad is None, f"Corrupt ZIP member: {bad}"
    names = z.namelist()
    required = [
      "01_KINDLE/Kindle_Manuscript.epub",
      "01_KINDLE/Kindle_Front_Cover_1600x2560.jpg",
      "02_PAPERBACK/Paperback_Full_Wrap.pdf",
      "02_PAPERBACK/Paperback_Interior_PROOF_NOT_FINAL.pdf",
      "03_HARDCOVER/Hardcover_Full_Wrap.pdf",
      "03_HARDCOVER/Hardcover_Interior_PROOF_NOT_FINAL.pdf",
      "04_A_PLUS_CONTENT/Aplus_Module_Plan.txt",
      "04_A_PLUS_CONTENT/Aplus_Content_Copy.txt",
      "05_ILLUSTRATIONS/60_Plate_Production_Manifest.txt",
      "05_ILLUSTRATIONS/Plate_Asset_Register.csv",
      "06_PRINT_SPECS/KDP_COVER_DIMENSIONS.txt",
      "README_KDP_VALIDATION.txt",
      "PACKAGE_STATUS.json"
    ]
    missing = [x for x in required if x not in names]
    assert not missing, f"Missing expected package files: {missing}"
    package_status = json.loads(z.read("PACKAGE_STATUS.json").decode("utf-8"))
    assert package_status.get("status") == "INCOMPLETE_NOT_KDP_UPLOAD_READY", "Package readiness status must be explicit and conservative"
    assert package_status.get("checks", {}).get("amazonSubmission") is False, "QA must never submit to Amazon"
    assert package_status.get("checks", {}).get("printInteriorProofPdfsGenerated") is True, "Rasterized print interior proof files must be recorded in readiness metadata"

    epub_bytes = z.read("01_KINDLE/Kindle_Manuscript.epub")
    (root / "sample.epub").write_bytes(epub_bytes)
    with zipfile.ZipFile(root / "sample.epub") as epub:
        assert epub.testzip() is None, "EPUB ZIP structure is corrupt"
        epub_names = epub.namelist()
        epub_chapters = [n for n in epub_names if re.fullmatch(r"OEBPS/chapter\d{2}\.xhtml", n)]
        assert len(epub_chapters) >= 2, f"Expected at least 2 structured EPUB chapters, found {len(epub_chapters)}"
        for x in ["mimetype", "META-INF/container.xml", "OEBPS/content.opf", "OEBPS/chapter01.xhtml", "OEBPS/chapter02.xhtml", "OEBPS/nav.xhtml"]:
            assert x in epub_names, f"Missing EPUB member: {x}"
        for x in ["META-INF/container.xml", "OEBPS/content.opf", "OEBPS/chapter01.xhtml", "OEBPS/chapter02.xhtml", "OEBPS/nav.xhtml"]:
            ET.fromstring(epub.read(x))
        images = [n for n in epub_names if re.fullmatch(r"OEBPS/images/plate-\d{3}\.jpg", n)]
        assert len(images) == 60, f"Expected 60 optimized EPUB illustrations, found {len(images)}"
        ns = {"h": "http://www.w3.org/1999/xhtml"}
        illustrations = [image for name in epub_chapters for image in ET.fromstring(epub.read(name)).findall(".//h:figure/h:img", ns)]
        assert len(illustrations) == 60 and all(x.get("alt") for x in illustrations), "All 60 illustrations must have alt text and figure markup"
        assert "<h1>Sources</h1>" in epub.read(epub_chapters[-1]).decode()
        assert all("<h2>References</h2>" not in epub.read(n).decode() for n in epub_chapters[:-1])
        assert any("https://example.org/qa-source" in epub.read(n).decode() for n in epub_chapters)
        assert package_status["counts"]["epubIllustrations"] == 60
        toc = epub.read("OEBPS/nav.xhtml").decode("utf-8")
        assert "The Hidden City" in toc and "The Evidence" in toc, "EPUB navigation TOC is missing chapter links"

    for x in ["02_PAPERBACK/Paperback_Full_Wrap.pdf", "03_HARDCOVER/Hardcover_Full_Wrap.pdf"]:
        data = z.read(x)
        assert data.startswith(b"%PDF-"), f"Invalid PDF signature: {x}"

    paperback_cover_raw = z.read("02_PAPERBACK/Paperback_Full_Wrap.pdf").decode("latin1")
    assert "/MediaBox [0 0 903.630 666.000]" in paperback_cover_raw, "Paperback cover PDF page size does not match the 12.550416 x 9.25 inch KDP formula dimensions"

    proof_names = ["02_PAPERBACK/Paperback_Interior_PROOF_NOT_FINAL.pdf", "03_HARDCOVER/Hardcover_Interior_PROOF_NOT_FINAL.pdf"]
    proof_reports = []
    for x in proof_names:
        data = z.read(x)
        assert data.startswith(b"%PDF-"), f"Invalid interior proof PDF: {x}"
        raw = data.decode("latin1")
        assert re.search(r"/Count\s+128", raw), f"Interior proof must contain exactly 128 pages: {x}"
        assert len(re.findall(r"/Subtype /Image", raw)) == 128, f"Expected one 300-DPI page image per page: {x}"
        assert len(re.findall(r"/Width 1800 /Height 2700", raw)) == 128, f"Expected 1800x2700 page rasters: {x}"
        assert "/MediaBox [0 0 432.000 648.000]" in raw, f"Unexpected 6x9 trim MediaBox: {x}"
        proof_reports.append({"file": x, "pages": 128, "pageRaster": "1800x2700", "trim": "6x9", "kind": "rasterized proof; not final embedded-font interior"})

    cover_dims = z.read("06_PRINT_SPECS/KDP_COVER_DIMENSIONS.txt").decode("utf-8")
    assert "Paperback spine width: 0.300416 inches" in cover_dims, "Premium Color paperback spine formula is incorrect"
    assert "Paperback full cover width: 0.125 + 6 + 0.300416 + 6 + 0.125 = 12.550416 inches" in cover_dims, "Paperback cover width calculation is incorrect"
    assert "Paperback full cover height: 0.125 + 9 + 0.125 = 9.250 inches" in cover_dims, "Paperback cover height calculation is incorrect"
    assert "Hardcover panel/hinge/wrap geometry: NOT VALIDATED" in cover_dims, "Hardcover template limitation must remain explicit"

    manifest = z.read("05_ILLUSTRATIONS/60_Plate_Production_Manifest.txt").decode("utf-8")
    entries = re.findall(r"^\d{3} \| Chapter", manifest, re.M)
    assert len(entries) == 60, f"Expected 60 manifest rows, found {len(entries)}"
    assert "QA_TEST_ONLY_low_resolution" not in manifest, "Low-resolution asset must not be selected for the proof"
    assert manifest.count("QA_TEST_ONLY_plate_") == 60, "Proof must select every qualified plate"
    assert any("QA_TEST_ONLY_low_resolution" in n for n in names), "Unused imported asset should still be included for reference"
    assert package_status["counts"]["platesUsedInProof"] == 60
    assert package_status["counts"]["minimumPlacedPlatePpi"] >= 300
    actual_plate_files = [n for n in names if n.startswith("05_ILLUSTRATIONS/Plates/") and n.lower().endswith((".jpg",".jpeg",".png",".webp"))]
    qa_only_plate_files = [n for n in actual_plate_files if "QA_TEST_ONLY" in n]
    production_plate_files = [n for n in actual_plate_files if n not in qa_only_plate_files]
    interiors = [n for n in names if re.search(r"(interior|print.*pdf)", n, re.I) and n.lower().endswith(".pdf")]

    limitations = [
      "No production historical/AI illustration set is supplied; the QA ZIP contains 60 selected synthetic plates and one rejected low-resolution fixture, not publication assets. The 60 real plate assets are still missing.",
      "Only rasterized 300-DPI interior proof PDFs are generated. Final embedded-font production interiors and KDP Previewer approval remain outstanding.",
      "Paperback wrap uses estimated spine/bleed dimensions; it is not validated against a current KDP template.",
      "Hardcover wrap dimensions in this test are placeholders and must be replaced with exact dimensions from the user's KDP template.",
      "Structured chapter files and navigation are generated when manuscript headings are recognized; run Kindle Previewer and manually review all formatting before upload.",
      "A+ images are only included if manually uploaded; this test did not submit anything to Amazon."
    ]
    report = {
      "result": "STRUCTURAL EXPORT PASS — NOT KDP UPLOAD READY",
      "zipIntegrity": "PASS",
      "requiredFiles": "PASS",
      "packageStatusJson": package_status,
      "epubZipAndXml": "PASS",
      "epubChapterFiles": len(epub_chapters),
      "pdfSignatures": "PASS",
      "plateManifestRows": len(entries),
      "actualPlateImageFiles": len(actual_plate_files),
      "qaOnlySyntheticImages": len(qa_only_plate_files),
      "productionPlateImages": len(production_plate_files),
      "printInteriorPdfs": len(interiors),
      "printInteriorProofPdfs": len(proof_names),
      "interiorProofValidation": proof_reports,
      "packageFiles": names,
      "blockingLimitations": limitations,
      "sampleOnly": True,
      "noKDPSubmission": True
    }
    (root / "package-inspection.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))

# Review bundle is not publication; verify separate interior/cover files and manual handoff.
review_zip = root / "assembled-review.zip"
with zipfile.ZipFile(review_zip) as review:
    assert review.testzip() is None
    report = json.loads(review.read("PACKAGE_REVIEW.json"))
    assert report["status"] == "FILES_ASSEMBLED_MANUAL_KDP_REVIEW_REQUIRED"
    assert report["amazonSubmitted"] is False
    assert report["kindle"]["plates"] == 60 and report["print"]["plates"] == 60
    manifest_name = "00_START_HERE/FILE_MANIFEST.json"
    manifest = json.loads(review.read(manifest_name))
    assert manifest["schema"] == "DAMPY_STORY_REVIEW_V1" and manifest["sharedPlateCount"] == 60
    assert {x["path"] for x in manifest["entries"]} == set(review.namelist()) - {manifest_name}
    for entry in manifest["entries"]:
        payload = review.read(entry["path"])
        assert len(payload) == entry["bytes"] and hashlib.sha256(payload).hexdigest() == entry["sha256"]
    assert "06_EDITORIAL_SOURCE/Master_Manuscript.txt" in review.namelist()
    promo = review.read("07_LAUNCH/Promo_Copy_Drafts.txt").decode()
    assert sum(line[:2] in ("1.", "2.", "3.", "4.", "5.", "6.") for line in promo.split("FIVE-STEP LAUNCH")[0].splitlines()) == 6
    assert sum(line[:2] in ("1.", "2.", "3.", "4.", "5.") for line in promo.split("FIVE-STEP LAUNCH")[1].splitlines()) == 5
    assert "only approved live formats" in promo and "Author bio draft:" in promo
    strategy = review.read("07_LAUNCH/Amazon_First_Strategy.txt").decode()
    assert strategy.startswith("AMAZON KDP FIRST | " + manifest["title"])
    assert "history writing" in strategy and "MARKET DEMAND" in strategy
    import csv, io
    evidence = list(csv.DictReader(io.StringIO(review.read("07_LAUNCH/Market_Evidence_Log.csv").decode())))
    assert {"US", "UK", "India"}.issubset({x["Market"] for x in evidence})
    assert all(x["Demand status"] == "UNVERIFIED" and not x["Observed signal"] for x in evidence)
    scenarios = list(csv.DictReader(io.StringIO(review.read("07_LAUNCH/Royalty_Scenarios.csv").decode())))
    assert len(scenarios) == 9 and {x["Scenario"] for x in scenarios} == {"Low", "Base", "High"}
    assert scenarios[0]["Estimated royalty"] == '=IF(COUNT(D2:E2)=2,D2*E2,"")'
    assert all(x["Break-even units"].startswith("=IF(") and not x["Units assumed"] for x in scenarios)
    estimates = list(csv.DictReader(io.StringIO(review.read("07_LAUNCH/Market_and_KU_Scenarios.csv").decode())))
    assert len(evidence) == len({r["Market"] for r in evidence}) == 14
    assert len(estimates) == len(evidence) * 3
    for market in evidence:
        rows = [r for r in estimates if r["Market"] == market["Market"]]
        assert [r["Scenario"] for r in rows] == ["Low", "Base", "High"]
    for n, r in enumerate(estimates, 2):
        assert r["KU eligible"] == "No" and not r["Monthly KU reads"]
        for field in ("Sales royalties", "KU royalties", "After costs"):
            assert r[field].startswith("=IF(") and r[field].rstrip(")").endswith(',""'), (field, r[field])
        assert f'K{n}*L{n}*M{n}' in r["KU royalties"] and f'J{n}="Yes"' in r["KU royalties"]
        assert f'O{n}+P{n}-N{n}' in r["After costs"] and f'D{n}*E{n}' in r["Sales royalties"]
        if r["Market"] in ("US", "UK", "India"):
            assert r["Currency"] == {"US":"USD", "UK":"GBP", "India":"INR"}[r["Market"]]
    wide = review.read("08_WIDE_EBOOK/Store_Release_Guide.txt").decode()
    stores = {
        "Google_Play_Books": ("GOOGLE PLAY BOOKS", "support.google.com/books/partner"),
        "Apple_Books": ("APPLE BOOKS", "authors.apple.com"),
        "Kobo": ("KOBO", "kobowritinglife.zendesk.com"),
    }
    for slug, (label, domain) in stores.items():
        guide = review.read(f"08_WIDE_EBOOK/{slug}_Listing_and_Launch.txt").decode()
        assert guide.startswith(label + " | " + manifest["title"])
        for phrase in (domain, "active KDP Select", "Market demand: UNKNOWN", "Royalty_Scenarios.csv", "Promotion:"):
            assert phrase in guide, f"{slug} lacks: {phrase}"
    assert wide.startswith("MULTI-STORE EBOOK GUIDE | " + manifest["title"])
    assert "SELECT NOT REQUESTED IN THIS PACKAGE" in wide and "90-day" in wide
    for item in ("01_KINDLE/Book.epub", "Google Play Books", "Apple Books", "Kobo Writing Life", "Do not submit the outer ZIP"):
        assert item in wide, f"Missing wide release guidance: {item}"
    launch_guide = review.read("07_LAUNCH/Book_Publish_Assistant.txt").decode()
    assert launch_guide.startswith("BOOK PUBLISH ASSISTANT | " + manifest["title"])
    for phrase in ("US, UK, India", "history writing", "break-even", "No bestseller", "Amazon Previewers"):
        assert phrase in launch_guide, f"Launch guide lacks: {phrase}"
    audit = review.read("07_LAUNCH/Revenue_Audit_30_60_Days.md").decode()
    for marker in ("Book:", "Day 7", "Day 30", "Day 60", "not a forecast"):
        assert marker in audit
    tracker = list(csv.DictReader(io.StringIO(review.read("07_LAUNCH/Revenue_Audit_Tracker.csv").decode())))
    assert [entry["Period"] for entry in tracker] == ["Day 7", "Day 30", "Day 60"]
    assert all(entry["Earned royalties"] == "" and entry["Cash received"] == "" for entry in tracker)
    assert "07_LAUNCH: revenue audit" in review.read("00_START_HERE/Read_Me_First.txt").decode()
    assert "04_A_PLUS/Module_Upload_Guide.txt" in review.namelist()
    assert "Do not upload the ZIP itself" in review.read("00_START_HERE/Read_Me_First.txt").decode()
    for member in ("02_PAPERBACK/Interior_6x9_No_Bleed.pdf", "02_PAPERBACK/Cover_Full_Wrap.pdf", "03_HARDCOVER/Interior_6x9_No_Bleed.pdf", "03_HARDCOVER/Cover_Full_Wrap.pdf"):
        assert review.read(member).startswith(b"%PDF-")
    assert review.read("02_PAPERBACK/Cover_Full_Wrap.pdf") != review.read("03_HARDCOVER/Cover_Full_Wrap.pdf")
    refs = json.loads(review.read("05_METADATA/Bibliography.json"))
    assert len(refs) >= 2 and all(r["url"].startswith("https://") and r["citation"] for r in refs)
    credits = json.loads(review.read("05_METADATA/Illustration_Credits.json"))
    assert len(credits) == 60 and all(x["credit"] and x["caption"] for x in credits)
    assert any(x["origin"] == "ai" and x["caption"].startswith("AI reconstruction") for x in credits)
    aplus = json.loads(review.read("04_A_PLUS/Image_Specs_and_Alt_Text.json"))
    assert aplus[0]["width"] >= 970 and aplus[0]["height"] >= 300
    assert 0 < aplus[0]["bytes"] < 2000000 and aplus[0]["alt"]
    assert "01_KINDLE/Book.epub" in review.namelist()
    (root / "assembled-review.epub").write_bytes(review.read("01_KINDLE/Book.epub"))
    with zipfile.ZipFile(root / "assembled-review.epub") as book:
        chapters = sorted(x for x in book.namelist() if re.fullmatch(r"OEBPS/chapter\d{2,}\.xhtml", x))
        source_page = book.read(chapters[-1]).decode()
        assert "<h1>Sources</h1>" in source_page and "Plate 1" in source_page
        assert all("<h2>References</h2>" not in book.read(x).decode() for x in chapters[:-1])
