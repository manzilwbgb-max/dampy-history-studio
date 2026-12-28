# Book package: format for reusable packaging

For Codex. **Version 2.** It replaces version 1, which must not be used any more.

One JSON file holds a book that was written in DAMPY, so that another tool can build files from it without reading DAMPY's own storage. The person makes it with **Download the book package (JSON)** in the Research tab. It stays on their device. The manuscript is private, so a packager must not send it anywhere, publish it or upload its files.

Samples with invented content: [`sample-book-package.json`](sample-book-package.json) and [`sample-result.json`](sample-result.json). Both are checked by the tests.

## What changed from version 1
- **Where the text came from** is listed for each chapter and for the outline in `origins` and `outlineOrigins`. `writtenBy` is gone, because it lost the AI label after an edit.
- **`manuscript.sha256`** ties the package to one exact text. The result has to name the same value.
- **`ready` is stricter.** A partial, empty, unchecked or unconfirmed chapter is refused.
- **`disclosure`** says whether KDP's question about AI-generated text applies.
- A version 1 package is refused, also as a draft. Make it again in DAMPY.

## Input: `dampy.book-package`

| Field | Type | Notes |
| --- | --- | --- |
| `format`, `version` | text, number | `"dampy.book-package"` and `2`. Refuse any other version. Ignore fields you do not know. |
| `id` | text | The same for the same approved outline. Two packages with the same `id` can hold different texts, so compare `manuscript.sha256`. |
| `createdAt` | ISO date | |
| `status` | `draft` or `ready` | See **Ready** below |
| `manuscript` | object | `sha256` (64 lower-case hex digits) and `covers` (`"dampy.manuscript/2"`, the recipe below) |
| `book` | object | `title`, `subtitle`, `author`, `language`, `topic`, `description` (texts), `keywords`, `subjects` (lists of texts), `outlineOrigins` (list). Empty text or an empty list means "not given". Do not fill it in. |
| `approval` | object | `outlineApprovedAt` (ISO date), `searchWordsChecked` (true or false) |
| `disclosure` | object | `aiGeneratedText` and the rule it follows |
| `chapters` | list | In order. See below. |
| `sources` | list | `id`, `title`, `url` (https), `recordConfirmed` |

Each chapter has `number` (from 1), `title`, `summary`, `text` (paragraphs separated by an empty line, no markup), `status`, `toCheck` (how many items the author still has to check), `origins` and `sources` (source ids).

`status` is `done`, `partial` (the AI stopped halfway), `open` (typed or pasted, and not marked as finished), `todo`, `notes` (needs notes) or `source` (needs a credible source).

`recordConfirmed` means that the page or DOI exists and matches the topic or claim. It does not mean that anyone checked what it says. `description`, `keywords` and `subjects` are empty until the person has checked them. The package holds no sales, prices, royalties or tax. Pictures and covers are not in version 2.

The text is what the Research tab holds. Later edits in DAMPY's Production tab are not in the package, and the app says so when the two differ.

## Where the text came from

`origins` and `outlineOrigins` are lists, because one chapter can have several origins. Each entry has `kind`, `tool` and `parts`:

| `kind` | `tool` | Meaning |
| --- | --- | --- |
| `ai` | `built-in` | Written by the browser's own AI inside DAMPY. `parts` names the saved parts (`opening`, `middle`, `closing`, or `elsewhere` for text moved from another place), each with `edited` true or false. |
| `ai` | `other` | The person said that another AI tool wrote it |
| `author` | empty | The person said that they wrote it |
| `other` | empty | The person said that another person or source wrote it. Rights are theirs to check. |
| `rules` | empty | Only for the outline: made by DAMPY from the cited notes, without AI |
| `unconfirmed` | empty | Nobody has said yet |

The list is empty only when the chapter has no text. `parts` is empty for every kind but the first.

- **An AI label stays.** Editing, retyping, moving, restoring or a new outline never removes it. Do not drop it in your files either.
- DAMPY never guesses from the writing. `author`, `other` and `ai` with `other` are the person's own answers.
- `disclosure.aiGeneratedText` is `yes` when any entry is `ai`, `unknown` when none is but something is unconfirmed, and otherwise `none-recorded`. The rule behind it was given by the project owner on 27 December 2026: KDP requires AI-generated text to be disclosed, even after it was edited. No link came with it.
- The outline counts, because its titles are printed in the book. The description and search words have no origin of their own: DAMPY puts them together by fixed rules from the topic and the outline, not with AI, and they are shop details, not text in the book.
- A packager must not answer KDP's question. It passes the value on, and the person answers it.

## The exact manuscript: SHA-256

The hash covers the titles, the order, the text and the origins. Build one byte string and hash it:

1. Turn every item below into text, and that text into UTF-8 bytes. Change nothing first: no trimming, no Unicode normalisation. Line breaks are a single `\n`.
2. Write each item as its length in bytes (decimal), a colon, the bytes and a comma. `History` becomes `7:History,`.
3. The items, in this order:
   - `dampy.manuscript/2`, `book.title`, `book.subtitle`
   - the origins of `book.outlineOrigins`
   - the number of chapters
   - for each chapter: `number`, `title`, `text`, then the origins of `origins`
4. A list of origins is written as its number of entries, then for each entry `kind`, `tool`, the number of `parts`, and for each part its `name` and the words `edited` or `as written`.

In Python:

```python
import hashlib, json

def manuscript_sha256(package):
    out = []
    def put(value):
        data = str(value).encode("utf-8")
        out.append(str(len(data)).encode() + b":" + data + b",")
    def origins(entries):
        put(len(entries))
        for entry in entries:
            put(entry["kind"]); put(entry["tool"]); put(len(entry["parts"]))
            for part in entry["parts"]:
                put(part["name"]); put("edited" if part["edited"] else "as written")
    book, chapters = package["book"], package["chapters"]
    put("dampy.manuscript/2"); put(book["title"]); put(book["subtitle"]); origins(book["outlineOrigins"])
    put(len(chapters))
    for chapter in chapters:
        put(chapter["number"]); put(chapter["title"]); put(chapter["text"]); origins(chapter["origins"])
    return hashlib.sha256(b"".join(out)).hexdigest()
```

The bytes for the sample package begin with

```
18:dampy.manuscript/2,26:Bells of the Invented Lake,29:A made-up history for testing,1:1,5:rules,0:,1:0,1:2,1:1,14:The first bell,
```

and its value is

```
2f0c4faf16a97087d20820f1fa00f609c57fda4b93b63c65f7b9198812f0fcfd
```

Work the value out yourself before you build, and stop if it differs. Any change to the text, the order, a title or an origin gives another value, and DAMPY then tells the person that the older package is out of date. Where DAMPY can't make a SHA-256, it makes no package.

The hash shows that a package and a result belong to the same text. It is not a signature and does not show who made the file.

## Ready

A package may say `ready` only when all of this holds for every chapter: `status` is `done`, `text` is not empty, `toCheck` is 0, and `origins` has no `unconfirmed` entry. The outline must have no `unconfirmed` entry either. DAMPY checks this when it makes the file, and `checkPackage` refuses any other `ready` package. A `draft` may hold such chapters, and everything built from it has to be marked as a draft.

## Output: `dampy.book-package-result`

| Field | Type | Notes |
| --- | --- | --- |
| `format`, `version` | text, number | `"dampy.book-package-result"` and `2` |
| `packageId` | text | The `id` of the package |
| `manuscriptSha256` | text | The value you worked out from the package you built from. It must equal `manuscript.sha256`. |
| `outcome` | `ok` or `failed` | |
| `draft` | true or false | Must be `true` when the package was a `draft` |
| `files` | list | `role`, `name`, `type`, `bytes`, `sha256` (of the file itself) |
| `problems` | list of texts | Has to say why when the outcome is `failed` |

`role` is `epub`, `cover`, `print-interior`, `print-cover`, `details` or `other`. `name` is a plain file name without a folder, and each name appears once. There is no field for an upload or a store address, because a packager must not make one.

## Checks you can reuse
`vendor/dampy-weekly.js` has no page access and also loads in Node 20 or later, next to `dampy-research.js`:

```js
const W = require('./vendor/dampy-weekly.js');
await W.checkPackage(input);     // [] when valid, otherwise the problems in words. It also works out the SHA-256 again.
W.checkResult(output, input);    // the same for the answer
```

`checkPackage` answers a promise from version 2 on, so wait for it.

DAMPY does not read a result back yet. The other-store files made inside DAMPY keep their own KDP Select lock, which a package does not lift: a tool that makes files for other stores has to ask the person about KDP Select first.
