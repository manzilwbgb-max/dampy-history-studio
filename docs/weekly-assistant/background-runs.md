# Background runs: interface for the Android app

For Antigravity. Version 1.

**Background runs do not work yet.** DAMPY's weekly research runs only while DAMPY is open. This page describes the web side, which is ready and tested. The native side (WorkManager job, WebView host, notification) does not exist, and no Android file is changed by this branch.

## What to call

All three functions are on `window.DampyPublishing` once the page has loaded.

| Function | Answer |
| --- | --- |
| `dueStatus()` | At once: `{v, due, week, reason, retryAfterMs, running}`. Makes no request. |
| `runDue({maxMs, runId})` | A promise with the report below (echoing `runId`, or a fresh `run-N` ID when omitted). Clears `lastRun()` synchronously so a previous run's report is never returned while a new run is pending. Starts or resumes this week's job if it is due, at most one. |
| `lastRun(runId?)` | With no argument: the report of the latest completed `runDue()` in this page, or `null` while the latest run is still pending. With a `runId`: delegates to `runResult(runId)`. |
| `runResult(runId)` | The report correlated with that exact `runId`, or `null` if that run is still pending, reused, evicted (last 20 runs kept), or unknown. |

`evaluateJavascript` does not wait for a promise. Pass a unique `runId` per call (`runDue({maxMs, runId})`), then poll `runResult(runId)` (or `lastRun(runId)`) every few seconds until it is no longer `null`, or pass the report on through a bridge method of your own. Calling `lastRun()` with no argument also returns `null` while a new run is pending, so polling will not read a prior run's report.

`maxMs` is the time you allow, from 5,000 to 3,600,000 (480,000 if left out). The job stops after the first saved step past that time. One step can take 15 seconds more, so leave a margin before your own limit.

## The report

```json
{"v": 1, "runId": "run-1", "week": "2027-01-04", "outcome": "finished", "message": "This week’s research is finished.",
 "retryAfterMs": null, "needsPerson": "approve-outline", "topics": 8, "topic": "Invented topic", "notes": 12, "stepsLeft": 0}
```

- `runId` correlates each report with the exact `runDue()` call that produced it (the caller's trimmed `runId`, up to 120 characters, or an auto-assigned `run-N` string).
- `week` is the Monday that names the job, in India time, whatever time zone the device uses.
- `retryAfterMs` is the shortest wait before the next call. `null` means that no retry is needed this week.
- `needsPerson` is `choose-topic`, `write-outline`, `approve-outline` or `null`. It is the reason for a notification.
- `message` is plain English for a log. `topic` is a public article title.

| `outcome` | Meaning | Retry |
| --- | --- | --- |
| `finished` | The research is complete | No |
| `done` | It was already complete | No |
| `time` | Your time limit was reached, and every finished step is saved | After 1 minute |
| `busy` | Another window has the job | After 90 seconds |
| `changed` | The record was changed elsewhere | After 1 minute |
| `quota` | A source is out of quota, offline or refusing | After 1 hour |
| `waiting` | The last try was stopped by a source less than an hour ago | After the rest of that hour |
| `offline` | No connection | After 1 hour, or when a connection is back |
| `storage` | A step could not be saved | After 1 hour |
| `empty` | No topics were found | After 1 hour |
| `failed` | Something unexpected | After 1 hour |
| `off` | The person switched the weekly run off | No |
| `clock` | Saved weeks are later than the device's date | No. Show the app |

Treat an outcome you do not know like `failed`.

## Rules for the native side
1. **Same data.** Use the app's own WebView profile and the same page address. Another origin or profile has its own empty storage, and the job would run twice.
2. **One job.** Use one unique periodic work item. The page also guards itself: one record per week, and one run at a time across windows (a browser lock, or a 90-second lease where that is missing). A second call never repeats a finished step.
3. **Needs a network.** Ask for a connected network. Open Library gets at most one request a second, so do not run the page several times to go faster.
4. **Keep the waits.** Do not call again before `retryAfterMs` is over.
5. **A killed job is safe.** Every step is saved. The next call goes on with the next step.

## What must not run in the background
`runDue()` never does any of these, and the native side must not press their buttons by script:
- approving an outline, or ticking the box for the search words
- writing chapters, or using the built-in AI
- loading the Book plan
- confirming KDP Select
- making, sharing or uploading files

A notification may open DAMPY at the Research tab. The person does the rest there.
