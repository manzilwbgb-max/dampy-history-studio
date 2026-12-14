# Amazon KDP verification: one record per title

Status for the first real title: **PENDING**. A synthetic fixture or passing GitHub workflow is not Amazon verification. This procedure is preparation only; it does not authorize a KDP account action or publication.

| Gate | What to verify on the same immutable review ZIP | Official guidance |
| --- | --- | --- |
| Kindle eBook | Open the final EPUB in Amazon Kindle Previewer. Resolve reported issues and inspect navigation, chapter breaks, illustrations, captions, credits, and layout across device types. Review the final upload in KDP Online Previewer when available. | [Kindle Previewer](https://kdp.amazon.com/en_US/help/topic/G202131170) · [Upload and Preview Book Content](https://kdp.amazon.com/en_US/help/topic/G200641240) |
| Paperback | Use the final 6 × 9 no-bleed interior and the separate full-wrap PDF, using the Amazon template for the selected trim, ink/paper and final page count. In the paperback draft, run Print Previewer and resolve errors; review page margins, front/spine/back positioning and barcode area. | [Paperback format](https://kdp.amazon.com/en_US/help/topic/G201834190) · [Cover Calculator](https://kdp.amazon.com/en_US/cover-templates) |
| Hardcover | Repeat independently in the hardcover draft using its own template and PDF wrap. Verify hinge and wrap areas; paperback dimensions and synthetic template sizes do not qualify. | [Print formatting issues](https://kdp.amazon.com/en_US/help/topic/G201834260) · [Cover Calculator](https://kdp.amazon.com/en_US/cover-templates) |
| A+ and rights | Check module-specific artwork and alternative text in the intended marketplace. Record source/license and decide the KDP declaration separately for AI-generated text, images (including cover), and translations. Distinguish preflight from A+ approval and Kindle Select enrollment. | [A+ guidelines](https://kdp.amazon.com/en_US/help/topic/G4WB7VPPEAREHAAD) · [AI/content guidelines](https://kdp.amazon.com/en_US/help/topic/G200672390) |

## Evidence to keep privately

For each checked edition, record the title, package SHA-256, edition-file hashes, print settings and template used where applicable, check date, previewer used, and result. Store diagnostics privately; do not commit screenshots, Amazon account data, real-title assets, or identifiers. If any submitted file or applicable print setting changes, rerun the affected checks. Do not use “Amazon verified,” “approved,” or “live” as interchangeable statuses. Only mark preview checks passed when there is evidence from the actual title. Amazon's publication review is a separate decision.
