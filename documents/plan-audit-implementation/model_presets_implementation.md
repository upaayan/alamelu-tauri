# Model presets: implementation

Plan: `model_presets_plan.md` (Astra PASS, round 2). Criteria: `model_presets_criteria.md`. Built 27 Dec 2026 on top of `8baf2f6`.

## What was built

- `apps/desktop/src/model-presets.ts` (new): what a preset is, why it can't be used, which level it is saved with, names, order, and the reading of a stored list.
- `apps/desktop/src/model-presets-bar.tsx` (new): the buttons and "Save as preset" beside the model name, in `composer-panel.tsx` and `new-thread-view.tsx`.
- `apps/desktop/src/settings-presets-group.tsx` (new): the group "Presets" in Settings > Models.
- `App.tsx`: a click in a thread calls `setSessionModel` with the level and stops sending in that thread until it is done; in the new-thread window it fills the three choices. A changed list shows at once, so two changes in a
  row both count.
- `app-store-composer.ts`: the optional level after the model, one line in the thread. `app-store.ts`, `app-store-persistence.ts`: the list in `ui-state.json`, kept also after a failed start. The new call
  `setModelPresets` in `ipc.ts`, `tauri-bridge.ts`, `preload.ts`, `main.ts`.
- `pi-auth-helper.ts`: pi's own thinking levels per model, passed on in `RuntimeModelRecord`.

Different from the plan: the settings group is a file of its own (96 lines), because it holds the state of each row. The code is about 530 lines instead of the 300 I estimated: 314 in the three new files, the rest are the
properties that hand the list through the existing components, and 58 lines of styles. The refusal of a level names only levels that the app lets him pick, not "off" or "max".

## Verification Round 1 (27 Dec 2026, this Mac, pi 1.9.0)

| Check | Result |
| --- | --- |
| `pnpm run check:tauri`: upgrade gate, type checks, renderer and backend build, Rust | exit 0; gate and protection tests OK; Rust 8 passed |
| Thread driver tests | 91 passed, 0 failed |
| Unit tests, with `model-presets.test.mjs` (4) and the levels through the real pi (1), real smoke included (one small message to Cursor `auto`) | 95 passed, 0 failed |
| Core window tests, whole, in four parts at once, with `model-presets.spec.ts` (3) | 89 passed, 9 skipped (as before), 1 failed: `provider-settings.spec.ts:51` |
| That test, repeated 5 times on its own | 5 passed in 16 s |
| After the last change (the wording of one refusal): types, `model-presets.test.mjs`, `model-presets.spec.ts` again | clean, 4 passed, 3 passed |
| **Real, only read:** thinking levels of his connected models through the app's own supervisor | 963 models, 0 without levels; login, settings and models files unchanged. Examples: `gpt-5.6-luna` off to max, `deepseek-flash` off, low, high, max, `gemini-4-neon` low to xhigh |

The one failure is again a wait of 5 s for pi's sign-in answer while four parts ran at once (opening the window took 10.0 s instead of about 1 s there); this work doesn't touch the sign-in.

| Criterion | Evidence |
| --- | --- |
| 1 Save | Window test "saves what a thread shows...": the suggested name, a typed one, an existing one in other capitals and an empty one refused, the same settings under a second name. New-thread window: "plain-1" with "low" shown is saved as "plain-1 off". Unit test for the levels |
| 2 One click | The same test: a click sets account, model and level and marks the preset. pi is made to take 2 s for the switch: meanwhile the Send button is off and Enter in the box sends nothing. The message is still there, 0 requests. Then Enter: the server got `second-account second-1 high`. New-thread window: the same line at the start of the thread. `settings.json` identical |
| 3 Settings | Third window test: a refused rename, a rename and a move in one go, delete; the order at the message box follows, the thread's model stays |
| 4 Can't be used | Unit test: all six reasons, and nothing greyed where pi leaves something open. Window test: a missing level, a provider that is not connected, a model switched off and on again; a thread that only the existing check can see as too long is refused and keeps model and level |
| 5 Not during a reply | Second window test, the reply held back: presets and "Save as preset" are off, and on again after it |
| 6 Kept by the app | First window test: closed and opened, same presets, same order; pi's folder has the same files. Unit test: a damaged list, and a foreign field is not kept |
| 7 Existing tests | The table above |

Pictures: `/private/tmp/alpi-next/presets-thread.png`, `presets-new.png`, `presets-settings.png` (taken before the buttons got 2 px of air above and below). Criteria 8 and 9 follow with the installation.

## Verification Round 2 (27 Dec 2026, the final code, after I1-1 to I1-5)

| Check | Result |
| --- | --- |
| `pnpm run check:tauri` | exit 0; gate and protection tests OK; Rust 8 passed |
| Thread driver tests | 91 passed, 0 failed |
| Unit tests, real smoke included | 95 passed, 0 failed |
| Core window tests, whole, in **three** parts at once | 90 passed, 9 skipped (as before), **0 failed**, 3.4 minutes. Four parts at once overload this Mac and take longer |

`model-presets.spec.ts` now also shows: a taken suggestion stays in the field; an open field goes when another preset is clicked; a model without thinking has its preset marked although the picker shows "low"; every file in pi's folder is
the same in content before the first save and after the restart.

After I2-1 (one word in `model-presets-bar.tsx`: a level the model doesn't have marks no preset): types clean, `model-presets.test.mjs` 4 passed, `model-presets.spec.ts` 3 passed.

## Installation (27 Dec 2026, 22:33 to 22:46)

**One commit, both machines:** `e918e6b` on `main`, pushed. GitHub "Native builds" run `52142137809` on that commit: both compatibility jobs and the Windows AMD64 build succeeded.
Its Mac app job was still waiting for a machine; the same job of the run before (`52134902920`) was cancelled by GitHub after 15 minutes because no Mac machine was free. The Mac app doesn't come from there.

| | Mac | Windows + WSL |
| --- | --- | --- |
| Installed from | local build of the commit, then `sign-tauri-candidate.mjs` | the run's installer, sha256 `e3051f72...47629636`, checked on the laptop before running; exit 0 |
| Backend `main.cjs` | `3ee5776e1dc6db00...ab80e7573` | the same `3ee5776e1dc6db00...ab80e7573` |
| Signature | valid, "Alamelu Pi Local Code Signing", hardened runtime | not signed, as before |
| pi and adapter | not touched: 1.9.0, stock 0.5.3 | not touched: 1.9.0, stock 0.5.3 |
| Thread list before and after | 274, 5 archived, 12 folders, list mark `c9490c2b8f1b`: same | 6, 0 archived, 4 folders, list mark `48f30aa396ea`: same; thread files and window state unchanged by the installer |
| Login, settings and model files | `a7583f2a9bd4`, `46bd4b7409c0`, `3ffed7b94fd4`: same | `3914362e052a`, `aa2a18773830`, `9b0e5a9a0244`: same |
| Old app kept | `/Applications/Alamelu Pi Tauri.app.before-presets-20261227` | `Alamelu Pi Maintenance\app-before-presets-20261227` |
| **"Save as preset" on a thread he already had** | beside "Google AI Ultra plan · gemini-4-neon xhigh" | beside "Meta · Meta Muse Spark 1.3 Contributor high" |
| Presets made for him | none | none |

The Mac app was closed before, was opened in the background for the look, and was quit normally afterwards: all 3 processes ended within 3 s. The Windows window was the one I had opened at 21:41; its six
threads were idle, it was closed normally, and the unsent draft (8 characters) is still there. The new app is open there since 22:45. Pictures: `/private/tmp/alpi-next/presets-mac-installed.png`,
`/private/tmp/alpi-wsl/window3.png` (cut off by the laptop's screen scaling; the names were read through Windows' own accessibility interface).

**Seen on the way, not part of this work and not changed:** on the Mac, Sudhir's repo-memory extension for pi (`~/.pi/agent/extensions/repomem.ts`) writes its text, about 39,000 characters, into a thread every time
pi starts for that thread (opening it after a start of the app, for example), hidden from view but part of what the model reads. My three openings today added three such entries to the thread that was open ("Update LLM Costs Dashboard", which has ten). It is so with every
version of the app, and in pi on the command line. WSL doesn't have the extension. Put to Sudhir with a proposal.
**Later the same evening, on his yes:** the extension adds the text once per thread, and that thread has one copy again (`repo-memories/documents/plan-audit-implementation/pi_context_once_*.md`).

**Records:** `REBUILD-PROTECTION.md` (new section, last verified release); the guide `documents/provider_login_guide.html` has the part "Model presets" (wording corrected after D1-1 to D1-3); the repo-memory card on Alamelu Pi's versions replaced (new:
`mem_87b44b45d804`, global like the old one; `memory_check`: OK); the maintenance kits on the Mac, in WSL and on Windows synced: 32 files each, one changed (`REBUILD-PROTECTION.md`), all equal to the manifest, and again after D1-4; the adapter check from the WSL copy: PASS, stock 0.5.3. My temporary files on the laptop are in
WSL's trash (`alpi-temp-20261227-presets`); no relay objects of mine are left.

Of the old app copies, only the last one stays on each machine (`before-presets-20261227`); my two older ones of the same day (`before-provider-auth`, `before-usage`) are in the Trash on both.
