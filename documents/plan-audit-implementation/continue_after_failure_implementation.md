# Continue with another model after a failure, and the thinking level as pi has it: implementation

Plan: `continue_after_failure_plan.md` (Astra PASS, round 2). Criteria: `continue_after_failure_criteria.md` ("Failure") and `thinking_level_shown_criteria.md` ("Level"). Built 28 Dec 2026 on top of `6fc67c3`.

## What was built

- `apps/desktop/src/continue-after-failure.json` (new): the sentence and the lists of wordings. `continue-after-failure.ts` (new): reads them and says what is left out. `continue-offer.tsx` (new): the strip above the message box.
- `app-store.ts`, `session-state-map.ts`, `desktop-state.ts`: a failed run is remembered per thread, in memory; the window gets only the reason, provider and model.
- `app-store-composer.ts`: `switchModel` (taken out of `setSessionModel`), `continueWithModel`, `sendAndEndOffer`; sending without touching the box. A model or level picked by hand and a continuation keep each other out in a thread until they are done (`changeByHand`).
- `pi-rpc-driver.ts`, `types.ts`, `rpc-desktop-driver.ts`: both setters return the provider, model and level pi has after the change, from `get_state`; `createSession` too; `runFailed` carries a message that pi itself refused.
- `user-facing-errors.ts`: the sentence for a renewal without an answer.
- `App.tsx`, `composer-panel.tsx`, `main.css`, and the new call in `ipc.ts`, `tauri-bridge.ts`, `preload.ts`, `main.ts`.
- `App.tsx`, `use-slash-menu.tsx`: after a model or level is picked, the store leaves the message box alone. The window clears a typed `/model` or `/thinking` if it was in the box at the pick and the thread and the box are still the same; anything else stays.
- `app-store.ts`: an error can belong to a thread he isn't looking at; then no banner shows in the one he sees.

Different from the plan, both smaller: the offer is not taken away before the switch; a lock per thread stops the second click, and the strip stays visible, switched off, while the switch runs. For the half-done switch no wrapper around pi was
needed: a test extension inside the real pi refuses the level "high" when it is asked for, before pi applies it, and leaves pi's own level after the model change alone.

## What the wordings pick (his 1,044 real failed replies, read only, full text, totals only)

| Kind | Replies |
| --- | --- |
| Login failed | 118 |
| Limit or credit used up | 36 |
| Model at capacity | 49 |
| No offer (internet, timeouts, renewals without an answer, too long, refused by the model, unknown model, a bare 429 or 403) | 841 |

## Verification Round 1 (28 Dec 2026, this Mac, pi 1.9.0)

| Check | Result |
| --- | --- |
| Core window tests, whole, in three parts at once, with `continue-after-failure.spec.ts` (4) and one new test in `model-presets.spec.ts` | 95 passed, 9 skipped (as before), 0 failed, 6 minutes |
| `pnpm run check:tauri`: upgrade gate, type checks, renderer and backend build, Rust | exit 0; Rust 8 passed |
| Thread driver tests, 2 of them new | 93 passed, 0 failed |
| Unit tests, with `continue-after-failure.test.mjs` (3) and one new sentence test | 99 passed, 0 failed |

| Criterion | Evidence |
| --- | --- |
| Failure 1 When | Unit test `continue-after-failure.test.mjs`: 17 wordings that count and 16 that don't, taken from his threads; the table above. Window test: a "does not exist" failure shows no strip |
| Failure 2 What | Window tests: after a used-up credit the presets are Neighbour (same account, other model), Big, Twin (same model, other account) and a grey "Wrong level" with its reason; "Same" (the failed model) is in neither presets nor list. After a failed login nothing of that account is in either |
| Failure 3 One click | First window test: a double click on "Big"; the server got one request, `flat big-1 high`, with "Earlier question", "Earlier answer", "My question" and the sentence once each, and nothing of "For later" or of the picture. Both are still in the box. Third test: pi refused "Look at this" for a missing login; it arrived once with its picture at the second account, no sentence, and stands once on the screen. Fourth test: a model too small for the thread is refused, model as before; a refused level: nothing sent, the box shows `big-1` and `low`, as pi's own `get_state` does, and the strip can be used again |
| Failure 4 Per use | Second window test: "pay-1 on second may charge per use. Continue with it?"; No: nothing switched or sent; Yes: one request to that account. The flat plan ("cursor") is not asked about |
| Failure 5 Never by itself | First window test: with the strip open, text typed, and a look at the other thread (no strip there), the server still has one request. The strip goes after a model picked by hand, after an ordinary message, and after a restart |
| Failure 6 Sentence | `user-facing-errors.test.mjs`: "The renewal of your xai login got no answer. Check the internet connection and try again."; a revoked login still "has expired" |
| Failure 7 Nothing else | First window test: pi's `settings.json` and the other thread's file are identical before and after |
| Level 1, 2 | Driver test, real pi: a new thread at "xhigh" shows "high"; another model shows pi's default "medium"; "xhigh" shows "high"; each equal to a second pi's `get_state`; `settings.json` identical. Without an answer from pi: the new model, no level, and an error. Window test: "high" becomes pi's default "low" after another model, "off" on a model that can't think, each equal to `get_state` |
| Level 3 | The same window test: "My question" and a picture stay while the level changes, nothing is sent; a typed `/thinking medium` is used up |
| Level 4 | The existing preset tests |
| Failure 8, Level 5 | The table above |

Pictures (dark, light, the list, the question): `/private/tmp/alpi-next/caf/shots.png`. Failure 9, 10 and Level 6 follow with the installation.

## Verification Round 2 (28 Dec 2026, after Implementation Audit Round 1; the lines on I2-2 and I2-4 are from after round 2)

Another thread's work kept the Mac very busy during these runs (load 30 to 59). Two tests ran into their own time limit; each passed when run again alone, nothing changed in between.

| Check | Result |
| --- | --- |
| Core window tests, whole, in three parts at once | 95 passed, 9 skipped (as before), 1 failed: `thread-usage.spec.ts:65` waited 5 s for the usage line after a model change; the picture taken at the failure shows the right line ("42k / 200k (21%)"), just later. Alone: passed |
| `pnpm run check:tauri` | exit 0; Rust 8 passed |
| Thread driver tests | 94 passed, 0 failed |
| Unit tests | 98 passed, 1 failed: "Tauri backend accepts /compact promptly" reached its 45 s limit. Its file alone: 2 passed, 34 s |

| Finding | Evidence |
| --- | --- |
| I1-1, I2-1 | Fourth window test, pi takes a second over the switch to "Neighbour". A level picked by hand and right after it a click on the offer: "pi is still taking your last pick in this thread. Nothing was sent." The click first and then a pick of `second · pay-1`: "This thread is just going on with another model."; the server's requests are `first shared-1 low`, `flat big-1 low`, `first first-2 low`, nothing to "second" |
| I1-2 | Same test: "Twin" clicked, a test extension moves on to `second · pay-1`: "pi now uses second:pay-1, thinking low, not what you picked. Nothing was sent.", the box shows it, pi's own `get_state` says the same. Driver test: what pi reports counts, not what was asked; no answer gives the new model without a level |
| I1-3 | Same test: the ordinary preset "Big", its level refused: the box shows `big-1` and `low`, the strip is gone |
| I1-4, I2-4 | Fifth window test: `/compact` under way, a message is queued: the remembered offer goes at once, the message arrives once after the compaction |
| I1-5 | Driver test: a refusal while Stop is under way: only `runCancelled` |
| I1-6 | Fourth window test: "Other thread" opened during a switch that fails: no banner there; back in the first thread the strip and pi's model show |
| I2-2 | Fourth window test: `/model` typed in both threads, a slow pick in the first, the other one opened meanwhile: its `/model` stays |
| I1-7 | Level window test: `/thinking` saved, "My second question" typed over it, a level picked: the message stays; `/thinking` still in the box: used up |

## Verification Round 3 (28 Dec 2026, 16:32 to 16:39, the final code, after Astra's PASS in round 4)

| Check | Result |
| --- | --- |
| Core window tests, whole, in three parts at once | 96 passed, 9 skipped (as before), 0 failed, under 4 minutes |
| `pnpm run check:tauri` | exit 0; Rust 8 passed |
| Thread driver tests | 94 passed, 0 failed |
| Unit tests | 99 passed, 0 failed |

I3-1: the level window test sends `/model second:second-1`, which pi takes two seconds over, and types "My next question" at once. The model changes, the question stays in the box and in the saved draft, nothing is sent.

## Seen on the way, not changed

If he clicks a thread while the app is still opening it (the first second after a start), the app opens it twice: `openSession` in the driver starts a second pi, whose copy then replaces the first. A message sent in that moment can come back
into the box without a word, or a switch fails once with "RPC session closed while replacing its Pi child". Nothing is lost. It is older than this work; a small fix would be to let the second call wait for the first. Put to Sudhir.

Marked by Astra as an old one in round 4: if pi refuses a typed command that was finished and sent within a third of a second, only the part saved before may come back into the box ("/model" instead of "/model x:y"). Put to Sudhir too.
