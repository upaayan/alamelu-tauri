# Model presets: plan

Criteria: `model_presets_criteria.md` (agreed by Sudhir, Astra PASS in round 2). Written 27 Dec 2026.

## How it works

1. **A preset** is `{ name, provider, modelId, thinkingLevel }`: names only, no login, always with a level. The list lives in the app's own state (`modelPresets` in `desktop-state.ts`) and is saved with it in
   `ui-state.json` on this machine, like the notification settings. One call `setModelPresets(list)` stores the whole list; the backend keeps only well-formed entries with different names, also
   when it reads the file. After a failed start the app writes an almost empty state file; the presets are kept there, as the window's transparency already is.
2. **The rules** are in one small file without other parts of the app in it, `apps/desktop/src/model-presets.ts`:
   - `presetProblem(preset, runtime, selectable, contextTokens)`: the reason why it can't be used now, or nothing. In this order: the models are still loading; the provider is not connected; the model is
     switched off in Settings > Models; pi no longer offers the model; the model has no such thinking level; the thread is too long for it (pi's own context count against 90% of the model's window, the
     share the existing check uses). What pi doesn't tell (levels, window, context right after a compaction) never greys a preset.
   - `levelToSave(shown, levels)`: the shown level if the model has it, or if pi doesn't tell the levels; the only one if the model has just one ("off" without thinking), whatever is shown; else nothing.
     Then the save is refused and says which levels the model has, or, when no level is shown at all, to choose one with `/thinking`.
   - `nameProblem(name, others)`: empty, or exists already (capitals ignored).
3. **pi's levels.** The app already asks pi for its model list in pi's own process (`snapshot` in `pi-auth-helper.ts`). Each model there also gets `thinkingLevels`, from pi's own rule
   (`AgentSession.prototype.getAvailableThinkingLevels` with that model; it needs only the model and gives `getSupportedThinkingLevels`). It is passed on in `RuntimeModelRecord`. If a later pi has no such
   function, the levels are unknown and nothing else is affected. No extra process and no request.
4. **One click in a thread.** `setSessionModel` gets one more, optional value: the thinking level. In `app-store-composer.ts` it makes the existing check first, sets the model, then the level (pi
   chooses one of its own when the model changes, so the order matters), and writes one line in the thread: "Model set to openai-codex:gpt-6-luna, thinking high". The written message stays, as with the model
   picker since the login round. Until both are set, this thread doesn't send: the Send button is off and Enter does nothing, so no message goes out with only half of the preset; the message waits in the
   box until he sends it. The ordinary picker passes no level and works as before.
   In the **new-thread window** a click fills the same three choices that the picker fills there; pi hears of them when the thread starts.
5. **What he sees,** one component `apps/desktop/src/model-presets-bar.tsx` directly after the model name and thinking level, in both places:
   - each preset as a small button with its name; provider, model and level in its tooltip; the one in use is marked;
   - a preset that can't be used is grey, its tooltip is the reason, and a click does nothing. During a reply or a switch all are off, as the picker is;
   - "Save as preset" whenever a model is shown. It opens a small field with a suggested name (`gpt-6-luna high`): Enter saves, Escape closes. What is refused says why there: the name, the level, or a model that
     can't be used.
6. **Settings > Models** gets a first group "Presets" in `settings-models-section.tsx`: name (typed over, Enter or leaving the field saves), provider, model and level, the reason if it can't be used, up, down and
   Delete. Empty: one line on how to save one. All of it only changes the list, never a thread.

## Files

| File | Change |
| --- | --- |
| `apps/desktop/src/model-presets.ts`, `model-presets-bar.tsx` (new) | rules; buttons and saving |
| `apps/desktop/src/composer-panel.tsx`, `new-thread-view.tsx`, `App.tsx`, `settings-view.tsx`, `settings-models-section.tsx`, `styles/main.css` | place and connect them |
| `apps/desktop/src/desktop-state.ts`, `ipc.ts`, `tauri-bridge.ts`, `electron/preload.ts`, `main.ts`, `app-store.ts`, `app-store-persistence.ts` | the list: state, call, saving |
| `apps/desktop/electron/app-store-composer.ts` (and the same call in `ipc.ts`, `tauri-bridge.ts`, `preload.ts`, `main.ts`, `app-store.ts`) | the optional level |
| `apps/desktop/electron/pi-auth-helper.ts`, `external-pi-auth-bridge.ts`, `external-pi-runtime-supervisor.ts`, `packages/session-driver/src/runtime-types.ts` | pi's levels per model |

About 300 lines without tests. pi, its files and the thread driver are not changed.

## Checks

| Criterion | Check |
| --- | --- |
| 1 | Window test `model-presets.spec.ts`, open thread: save with the suggested name and with a typed one, also the same settings under a second name; an empty and an existing name are refused. New-thread window: save there too. Unit test `model-presets.test.mjs`: `levelToSave` for a level that exists, a model with one level ("high" or nothing shown), a missing level, and no level shown |
| 2 | Same window test, two made-up accounts and models on a local server: with a message half written, a click changes model and level, marks the preset, the message is still there, the server got nothing; with the switch still under way, Enter in the message box sends nothing either; then the message is sent, and the server shows that account's key, model and level (`reasoning_effort`). New-thread window: click, start, same proof. pi's `settings.json` is identical at the end |
| 3 | Same file, Settings: rename, refused rename, move up and down, delete; the order at the message box follows; the thread keeps its model |
| 4 | Unit test: one case for each reason, and that unknown figures never grey. Window test: the model switched off in Settings greys the preset with its reason and a click changes nothing; switched on again, it works. A refusal by the existing check (a thread too long, made so that the greying doesn't see it) leaves model and level as they were |
| 5 | Window test with the reply held back on the server: presets off, on again after it |
| 6 | Window test: closed and opened again, the presets are there in the same order; pi's folder has no new or changed file except the thread itself and the ones it writes at any start. Unit test for reading the list back: damaged or double entries are dropped |
| 3 of the plan | `external-pi-auth-bridge.test.mjs`, which runs the real pi: a model with thinking and one without have pi's levels |
| 7 | `pnpm run check:tauri`, driver tests, unit tests, core window tests in four parts at once, once on the final code |
| 8 | As in the usage round: one commit, GitHub build, Mac signature, thread counts, file marks, backend hash, old apps kept. On both machines "Save as preset" is looked at on a thread he already has; nothing is saved or sent |
| 9 | `REBUILD-PROTECTION.md`, the guide's new part, the memory card, the three kits, commit and push |

## Going back

Both machines keep the app from before this round. It opens the same threads. It does not know presets and drops them from `ui-state.json` the first time it saves; nothing else is lost.

## Two small faults next to this, only if Sudhir says yes

Put to him on 27 Dec 2026, waiting for his answer: the app shows pi's real thinking level after a change by the ordinary picker; picking a thinking level no longer clears a written message. Without his yes, neither is
touched.
