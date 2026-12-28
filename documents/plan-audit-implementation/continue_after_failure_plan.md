# Continue with another model after a failure: plan

Criteria: `continue_after_failure_criteria.md` (agreed by Sudhir on 28 Dec 2026, Astra PASS in round 2). Built and installed together with the small round `thinking_level_shown_criteria.md`, whose changes are listed at the end.

## How it works

1. **Which failures count** is settings, not code: `apps/desktop/src/continue-after-failure.json` holds the sentence "Please carry on from where this stopped." and lists of wordings: `limit`, `login`, `capacity`, and `never`, which has the last
   word ("fetch failed", "Login cancelled", Cloudflare's dropped connections). One small function, `failureReason(message, settings)` in `apps/desktop/src/continue-after-failure.ts`, reads them; it gets pi's original text. What matches nothing
   gives no offer. A status number alone never counts as a limit: 429 also means "too fast", so the text must name a used-up limit or credit; the wordings follow pi's own list for that (`pi-ai/dist/utils/retry.js`) and his real failures.
2. **What the app remembers.** When a run fails for one of the three reasons, the store keeps for that thread, in memory only: the reason, the provider and the model. A failure of another kind, a finished or stopped run, a message sent, and a
   model picked by hand (picker, preset, slash menu or typed `/model`) remove it. So it is gone after a restart. Only if a message never leaves the driver (it throws, and the text goes back into the box) does the offer stay.
3. **A message pi refused for a missing login.** Two things must hold: pi itself answers that very `prompt` with `success: false`, and the text says for certain that there is no login (`refused` in the settings: "No API key found for"). The driver
   puts the refused message, as it was handed to pi, into its `runFailed` event; a dead or silent pi gives no such answer. The store keeps it next to point 2. A refusal with any other text ("Authentication failed for ... or network is
   unavailable", a compaction in progress) gives no offer. "No API key found for" in a failed reply, after pi took the message, is a failed login like any other: only the short sentence is sent. The warning that the network may be unavailable gives no offer there either.
   The app's own check before sending ("... isn't available. Your message was not sent.") stays as it is: the message goes back into the box, nothing failed in the thread, no offer.
4. **What he sees:** a quiet strip above the message box, `apps/desktop/src/continue-offer.tsx`: "Continue with another model", his presets as buttons, then "Another model..." with the usual list and its filter (the existing `ModelSelector`). It
   stands apart from the red message, so typing doesn't remove it. During a reply it is hidden, during a switch its buttons are off.
   - Presets and list leave out the same things, by one function: the model that failed on that account, and after a failed login the whole account. The same model on another account stays.
   - Of the presets that remain, one that can't be used is grey, with the reason as at the message box (`presetProblem`).
5. **Per use.** Before anything happens the strip asks "`model` on `provider` may charge per use. Continue with it?" with Yes and No, unless the provider is a subscription login or in `flat-plan-providers.json`: `planProviders` in
   `thread-usage.ts`, the rule of the usage round.
6. **The click** is one new call, `continueWithModel(workspace, thread, provider, model, level?)`:
   - It takes the offer out of the store first, so a double click can't send twice. Without an offer it does nothing.
   - It switches like the picker does, through one shared function taken out of `setSessionModel`: the check on the thread's length and the login, the model, then the preset's level.
   - Then it sends one message. The sentence goes through the existing `sendMessageToSession`, which gets an option to leave the box, its saved text and its pictures alone. A refused message goes straight to the driver as pi had it; it is still
     on the screen as his last message, so nothing is added or taken away there.
   - If anything before the sending fails, nothing is sent, the red message says why, and the offer comes back. The thread shows what pi has: the old model after a refused switch, the new one if only the level failed. A preset whose level pi
     answers with another one, or doesn't confirm, counts as failed too. Once the message has left, the old offer never comes back; a new failure makes a new one.
   - While it runs, the message box doesn't send, as during a preset.
7. **The sentence about the login:** one rule in `user-facing-errors.ts` before the one for an expired login: when the renewal got no answer ("fetch failed"), it says "The renewal of your xai login got no answer. Check the internet connection and
   try again." Everything else reads as before.

## Files

| File | Change |
| --- | --- |
| `apps/desktop/src/continue-after-failure.json`, `continue-after-failure.ts`, `continue-offer.tsx` (new) | wordings; rules; the strip |
| `apps/desktop/src/composer-panel.tsx`, `App.tsx`, `styles/main.css` | place and connect it |
| `apps/desktop/src/desktop-state.ts`, `ipc.ts`, `tauri-bridge.ts`, `electron/preload.ts`, `main.ts`, `app-store.ts`, `session-state-map.ts` | the remembered failure and the new call |
| `apps/desktop/electron/app-store-composer.ts` | shared switch, `continueWithModel`, sending without touching the box |
| `apps/desktop/electron/user-facing-errors.ts` | the sentence |
| `packages/session-driver/src/types.ts`, `packages/pi-rpc-driver/src/pi-rpc-driver.ts`, `apps/desktop/electron/rpc-desktop-driver.ts` | the refused message in `runFailed`; what pi has after a change (below) |

About 250 lines without tests. pi and its files are not changed.

## The small round: the level pi has

- `pi-rpc-driver.ts`: after `set_model` and after `set_thinking_level` the driver asks pi's `get_state` and keeps the level it reports; the same once in `createSession` when a model or level was given. Nothing is guessed: if pi doesn't say
  the level, the driver keeps the confirmed model without a level and says so in an error; the old level goes, and the message box shows none instead of the default. `setSessionModel` and `setSessionThinkingLevel` return the resulting model and level (`types.ts`, the desktop wrapper `rpc-desktop-driver.ts`), and
  the store takes them wherever it wrote back the requested ones: picker, preset, slash menu, typed `/model` and `/thinking`. Lines in the thread that already name a level name the one pi has; no other line changes.
- `app-store-composer.ts`: picking a level keeps the message in the box, with the rule the model picker has: only a typed `/thinking` is used up.

## Checks

| Criterion | Check |
| --- | --- |
| Failure 1, 6 | Unit test `continue-after-failure.test.mjs` with the real wordings, one of each kind, each with its expected answer; `user-facing-errors.test.mjs` for both login sentences. Before the audit the lists are also run once over the full text of all 1,044 real failures; only the totals per kind are recorded |
| Failure 2, 3, 5, 7 | Window test `continue-after-failure.spec.ts`, real pi, made-up accounts on a local server. An account answers "Usage limit reached": the strip shows; he types and attaches a picture; the failed model is missing from presets and list; a preset that can't be used is grey with its reason; the same model on the second account is there; one click on a preset: the server gets the earlier conversation and the sentence once, with that account, model and level, and nothing of the waiting text or picture; both are still in the box; the strip is gone. pi's settings and the other thread's file are the same as before, and the other thread never showed the strip |
| Failure 2, 3 | Same file: a login that fails (401): everything on that account is left out, and after a click only the short sentence is new. A message pi itself refuses for a missing login: it arrives once at the second account with its picture, no "Please carry on", and stands once on the screen |
| Failure 3 | Same file: a wrapper around the real pi (`PI_GUI_PI_BIN`) refuses the next `set_thinking_level` once pi has confirmed the model: nothing is sent, the app shows the model and level that pi's own `get_state` gives, the strip is back. A thread too long for the picked model: refused by the check, model as before, nothing sent |
| Failure 4 | Same file: an account that isn't a flat plan: No changes nothing, Yes goes on. A flat one goes on without a question |
| Failure 5 | Same file: the strip goes after a model picked by hand, after an ordinary message, and after a restart; a failure of another kind never shows it |
| Level 1, 2 | Driver test beside `login-change.test.mjs`, real pi: another model picked, a level the model doesn't have, a new thread with such a level; the driver's level equals pi's own `get_state`; pi's settings file is the same. Window test: a thread at "high" gets another model by hand, pi goes to its default "low"; the box shows what `get_state` says |
| Level 3, 4 | Window test: a level picked with text and a picture in the box keeps both and sends nothing; `/thinking` typed is used up. The existing preset tests |
| Both | `pnpm run check:tauri`, driver, unit and core window tests in three parts, once on the final code |
| Failure 9, 10, Level 6 | As in the presets round, with the rules for the laptop in criterion 9. The records step also removes the guide's "Good to know" note on lost messages |

## Going back

Both machines keep the app from before this round. Nothing is stored that an older version could trip over.
