# AskUserQuestion Local Test Dashboard

A local Node HTTP test harness that exercises the **real** `patches/antigravity/askUserQuestion.js` pause/resume engine, pending-question state, renderer picker, and `patches/antigravity/live.css` directly from disk (zero copies, zero drift).

## How to Run

From the repository root:

```powershell
npm run dashboard
```

Then open `http://127.0.0.1:4747` in your browser (override the port with `$env:PORT=4848; npm run dashboard`).

## Scenarios & What Each Proves

| Scenario | What it drives | What it proves |
| --- | --- | --- |
| **1. Ambiguous prompt -> model asks** | Simulated Gemini SSE emits `ask_user_question` functionCall + `[DONE]`, pauses via `wrapResWithAskUserQuestionPause`, opens the real picker, folds preset or custom answer into `onResume`. | `functionCall` and premature `[DONE]` never reach the client; answer folds back into the ORIGINAL turn on the SAME HTTP response with no duplicate user message. |
| **2. Clear prompt -> no picker** | Simulated Gemini SSE streams normal text + `[DONE]`. | Zero interference on clear prompts; no picker opens; 1 `writeHead`, 1 `end()`. |
| **3. Invalid tool args** | Model emits `ask_user_question` with invalid args (fewer than 2 options). | Picker does NOT appear; `wrapResWithAskUserQuestionPause` immediately resumes upstream with an error `functionResponse`. |
| **4. Round cap (3rd call refused)** | Pre-seeds 2 completed rounds in `createQuestionState({ maxRounds: 2 })`, then emits a 3rd `ask_user_question` call. | 3rd call is refused with a round-cap error `functionResponse`; no 3rd picker opens. |
| **5. Timeout (10s demo)** | Uses `createQuestionState({ maxRounds: 2, timeoutMs: 10000 })`; picker appears and waits. | If left unanswered for 10s, the proxy auto-resumes with `timedOut: true` ("user did not answer") on the same stream. |
| **6. Client abort mid-question** | Starts an ambiguous question, aborts the `fetch` after 900ms while the picker is open. | Pending question is cancelled immediately with 0 dangling pending entries and 0 unhandled rejections. |

## Verified Invariants

Every scenario run is checked for:
- `functionCallSuppressed`: no `ask_user_question` `functionCall` or `<ask_user_question>` tag frame leaks onto the wire.
- `doneSuppressedBeforeResume`: premature `data: [DONE]` is suppressed before resume.
- `singleWriteHead`: `res.writeHead` is called exactly once.
- `singleEnd`: `res.end` is called exactly once (or `<= 1` on client abort).
- `resumedWithOriginalTurnAndFunctionResponse`: resumed request `contents` contain the original user turn plus the `ask_user_question` `functionResponse`.
- `noUnhandledRejection` and `noDanglingPending`: zero unhandled promise rejections and zero leftover pending questions.

## How to Test in the Real Antigravity App

Assuming Antigravity has already been restarted so the latest `%LOCALAPPDATA%\antigravity-patch\` bundle and proxy are loaded:

1. Open a **NEW** chat and send an ambiguous prompt such as `build me a dashboard` -> expect the glass picker with 2-4 preset options, the `Recommended` badge on the default, numbered hotkeys (`1`-`4`), a free-text custom answer box, and Submit / Skip buttons.
2. Send a clear prompt such as `what is 2 + 2?` -> expect **NO** picker.
3. Send a concise one-liner such as `make it a qwerty keyboard` -> expect **NO** picker.
4. On an ambiguous prompt, type a custom answer in the free-text box and click **Continue** (or press `Enter`) -> the answer must fold into the **ORIGINAL** turn on the same stream with **no duplicated user message**.
5. If the live app misbehaves (e.g., picker does not appear, duplicates a turn, or leaks raw `<ask_user_question>` text), capture the **exact prompt**, the **exact symptom**, and any relevant **proxy log line**, and report it as a bug with the repro.
