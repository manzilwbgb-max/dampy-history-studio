# Book package: format for reusable packaging

For Codex. Version 1.

One JSON file holds a book that was written in DAMPY, so that another tool can build files from it without reading DAMPY's own storage. The person makes it with **Download the book package (JSON)** in the Research tab. It stays on their device. The manuscript is private, so a packager must not send it anywhere, publish it or upload its files.

Samples with invented content: [`sample-book-package.json`](sample-book-package.json) and [`sample-result.json`](sample-result.json). Both are checked by the tests.

## Input: `dampy.book-package`

| Field | Type | Notes |
| --- | --- | --- |
| `format`, `version` | text, number | `"dampy.book-package"` and `1`. Refuse any other version. Ignore fields you do not know. |
| `id` | text | The same for the same approved outline |
| `createdAt` | ISO date | |
| `status` | `draft` or `ready` | `ready` means that every chapter is written and has nothing left to check |
| `book` | object | `title`, `subtitle`, `author`, `language`, `topic`, `description` (texts), `keywords`, `subjects` (lists of texts). Empty text or an empty list means "not given". Do not fill it in. |
| `approval` | object | `outlineApprovedAt` (ISO date), `searchWordsChecked` (true or false) |
| `chapters` | list | In order. See below. |
| `sources` | list | `id`, `title`, `url` (https), `recordConfirmed` |

Each chapter has `number` (from 1), `title`, `summary`, `text` (paragraphs separated by an empty line, no markup), `status`, `toCheck` (how many items the author still has to check), `writtenBy` (`ai`, `author` or `nobody`) and `sources` (source ids).

- `recordConfirmed` means that the page or DOI exists and matches the topic or claim. It does not mean that anyone checked what it says.
- `writtenBy: "ai"` matters when a store asks about AI-generated text.
- `description`, `keywords` and `subjects` are empty until the person has checked them. They are suggestions, with no search figures behind them.
- The package holds no sales, prices, royalties or tax. Pictures and covers are not in version 1.

## Output: `dampy.book-package-result`

| Field | Type | Notes |
| --- | --- | --- |
| `format`, `version` | text, number | `"dampy.book-package-result"` and `1` |
| `packageId` | text | The `id` of the package |
| `outcome` | `ok` or `failed` | |
| `draft` | true or false | Must be `true` when the package was a `draft` |
| `files` | list | `role`, `name`, `type`, `bytes`, `sha256` |
| `problems` | list of texts | Has to say why when the outcome is `failed` |

`role` is `epub`, `cover`, `print-interior`, `print-cover`, `details` or `other`. `name` is a plain file name without a folder, and each name appears once. There is no field for an upload or a store address, because a packager must not make one.

## Checks you can reuse
`vendor/dampy-weekly.js` has no page access and also loads in Node next to `dampy-research.js`:

```js
const W = require('./vendor/dampy-weekly.js');
W.checkPackage(input);           // [] when valid, otherwise the problems in words
W.checkResult(output, input);    // the same for the answer
```

DAMPY does not read a result back yet. The other-store files made inside DAMPY keep their own KDP Select lock, which a package does not lift: a tool that makes files for other stores has to ask the person about KDP Select first.
