# Optional AI for public research topics: interface

Version 1. **Switched off, and not connected to anything.**

No online AI service is built in. `vendor/dampy-ai.js` names no company and holds no address and no key. No page loads it. A test fails if one does, or if the page's list of allowed addresses changes. The browser's own on-device AI, which DAMPY already uses for chapters when it is ready, is separate and sends nothing anywhere.

The file is the one door that a future service would have to go through. The checks sit in the door and not in the adapter, so an adapter can't leave one out.

## What an adapter is

```js
{ id: 'mock-ai', model: 'mock-1', send: async ({model, prompt, maxAnswer, signal}) => ({text, model, billed}) }
```

Exactly these three fields. Anything else, such as a second model, a fallback or a key, makes it unusable. `send` gets one question and answers once. It has to report `billed: false` and the model that answered.

`DampyAi.open({adapter, store, context, now})` gives `{status(), ask({kind, topic}), turnOff()}`. `ask` always answers with `{ok, reason, message, sent}` and, when it worked, `text`, `topic`, `checked: false` and an AI origin for the book's record.

## What has to be true, for every question

| Reason given | Condition |
| --- | --- |
| `adapter` | One service, one model, nothing else |
| `off` | The person switched it on. The default is off |
| `opt-in` | The person agreed to this service, this model and this version of the rules |
| `setup` | A proof shows a free tier with billing switched off. It is asked for again before each question and is at most 30 days old |
| `kind` | One of three fixed questions: `questions`, `angles`, `search`. There is no field for your own words |
| `private` | The topic isn't one of your titles or a phrase from your text or notes. If these can't be compared, the answer is no |
| `topic` | A public subject from DAMPY's own list, or an English Wikipedia article whose address matches its title. The public spelling is sent, never what was typed |
| `quota` | Fewer than the person's daily number, 20 at most. The question is counted and saved before it is sent |
| `storage` | That count could be saved |

After sending:

- A cost, or no clear statement that there was none (`billing`), or an answer from another model (`model`), switches everything off and forgets the agreement.
- If the service says its own limit is reached, questions stop for the day.
- A failed question counts and is not sent again.
- No other service or model is ever tried.

## Still open: what counts as proof

**The list of accepted proofs, `VERIFIERS`, is empty, so `setup` always says no.** The conditions can't be met today, whatever is saved on the device. That is on purpose.

A key does not show whether its project has billing switched on, and the person's word or a screenshot isn't a proof that the app can check. A proof would have to:

1. come from the provider itself, through an official call that states the billing status of the exact project the key belongs to,
2. show that the key belongs to that project,
3. be asked for again before each question, because billing can be switched on later,
4. itself be free, and need no wider access than reading that status.

Google documents a billing status for a project in its Cloud Billing API. Whether that meets all four points for a Gemini key was not checked. It needs a Google sign-in, which a key alone doesn't give.

## Before a service is connected

1. The owner decides on the service, and on what may be sent. Google's pricing page says that content sent on the free tier is used to improve its products.
2. A proof is added to `VERIFIERS`, with tests that it says no when it should.
3. The address is added to the page's allowed list, and the security tests are changed on purpose.
4. A screen asks for the agreement. It says what is sent, to whom and how many questions a day.
5. The record is kept under a name that doesn't start with `dampy_`, for example `dpub_ai_consent`. Workspace backups hold everything that starts with `dampy_`, and an agreement must not travel to another device.

## Tests

A1 to A3 in `.github/regression/publishing-core.cjs`, with a mock service and a mock proof that exist only in the tests. No live call was made.
