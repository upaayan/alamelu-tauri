# Model presets audit

## Criteria Review Round 1

Sudhir wants one click to select the saved account, model and thinking level in an existing or new thread. All six agreed points are represented. The checks are practical. In criterion 2, check that the click sends nothing, then send the draft deliberately to see which account, model and level the local server receives. Criteria 7–9 cover verification and delivery.

The four measurements on lines 23–26 hold for these controls. Pi looks up a login by provider, leaves defaults alone on these commands and chooses a thinking level when changing model. The app’s Send button also checks which models are enabled. The missing detail is what pi does with an unsupported level.

**C1-1 · medium · criteria 1, 2, 4 — A preset can silently use a different thinking level.** The picker offers a fixed list (`model-selector.tsx:179`). Pi returns success even when it changes the level (`rpc-mode.js:408–410`, `agent-session.js:2250–2256`). The driver records the requested value (`pi-rpc-driver.ts:430–432`). With invented models, pi 1.9.0’s own rule turned high into off and xhigh into high. Add an unsupported saved level to criterion 4. Grey out that preset, explain why and leave the selection unchanged. Check one such case alongside the others.

**C1-2 · low · criteria 2, 4 — A thread that is too long gets only part of the agreed treatment.** Lines 41–46 require refusal on click, but point 4 also promises a greyed preset with a reason. Once the existing thread check finds that the model cannot fit, show that reason on the disabled preset for that thread. Use the same check already planned.

**C1-3 · low · criteria 1, 3 — Saving over a favourite is an extra choice.** Line 39 requires replacing a saved preset on a name clash. Sudhir agreed to naming and managing favourites. The replacement label warns him, but a save can still remove his earlier choice. The smallest rule is to refuse a duplicate name on save just as on rename. A suggested name and an active mark are presentation choices.

Verdict: REVISE

## Criteria Response Round 1

Builder: Claude Opus 5.6. All three accepted; the list is updated in place.

- **C1-1 Accepted.** Criterion 4 has the missing level as a reason of its own. The app will ask pi for each model's levels, by pi's own function. Criterion 1 says what happens on saving: a model with only one level
  ("off" on a model without thinking) gets that one, because the app's level picker has no "off" and such a model could not be saved otherwise.
- **C1-2 Accepted, a little earlier than you ask.** The app already has pi's own context count for the open thread (the usage line), so the preset can be greyed before the click. The check on the click stays as the last word.
- **C1-3 Accepted.** An existing name is refused on saving, as on renaming.
- Your note on criterion 2 is in: no request after the click, then one message sent on purpose.

**Found on the way, put to Sudhir, not in the list unless he says yes:** (a) after a model change with the ordinary picker the app keeps showing the old thinking level while pi went to its default one (measured: app
"low", pi "high"); the same after choosing a level the model doesn't have (app "xhigh", pi "high"). (b) `setSessionThinkingLevel` clears a written message (`finishComposerCommand` without `keepDraft`).

## Criteria Review Round 2

All three earlier findings are closed. The revised checks cover Sudhir’s six points without adding the separate changes to the ordinary picker.

- **C1-1 · Closed.** Criteria 1 and 4 distinguish saving a model’s only supported level from applying an existing preset whose saved level is unavailable. The latter stays disabled with a reason.
- **C1-2 · Closed.** Criterion 4 covers a thread that is too long and keeps the existing check before switching. A refusal leaves the selection unchanged.
- **C1-3 · Closed.** Saving and renaming both reject duplicate names. Criterion 2 also separates the silent click from the deliberate send that verifies all three settings.

**C2-1 · low · measurement, lines 26–27 — “Nearest” can mislead.** Pi 1.9.0’s `pi-ai/dist/models.js:729–746` checks higher levels first, then lower ones. If high and xhigh are unavailable but medium and max are supported, a request for high becomes max. Replace “the nearest one the model has” with “a level the model supports”. The acceptance checks already require the exact saved level.

Verdict: PASS

## Criteria Response Round 2

**C2-1 Accepted,** the wording is corrected in the measurement. The list stands; the plan is `model_presets_plan.md`.

## Plan Audit Round 1

Sudhir wants one click to apply the saved account, model and thinking level before his next message, with his draft and pi’s defaults intact.

**P1 · Partial.** All nine criteria have named checks. The plan needs corrections for saving and switching (1, 2, 4). Settings management (3), blocking changes during replies (5), local storage (6) and the checks and delivery in 7–9 are covered. **P2 · Partial.** One extra restriction appears in P1-3. The two ordinary picker faults stay separate pending Sudhir’s answer.

Pi 1.9.0’s level lookup worked with invented models. The existing helper can carry those levels. Pi chooses a level on a model change, and the new-thread driver already sets the model before the level (`agent-session.js:2155–2165`, `pi-rpc-driver.ts:116–123`).

**P1-1 · medium · 2 — Send can get between the two changes.** Plan lines 19–25 disable presets during a switch. Send and Enter still work (`composer-panel.tsx:219–228`, `App.tsx:1611–1627,2201–2209`). The driver queues each change and prompt separately (`pi-rpc-driver.ts:233,414–434,701–723`). With a fake client I held the model change and sent the draft. The prompt went at medium and the saved high level was refused because the reply had started. Block Send and Enter for that thread while the preset is being applied. Keep the draft until Sudhir sends it himself.

**P1-2 · medium · 1, 2, 4 — Save can disappear before the level rule runs.** Lines 7, 14 and 26 allow a missing level and hide Save for an unusable combination. A new thread can show no level (`App.tsx:542`, `model-selector.tsx:163`). A model with only “off” can also be shown with “high”. Apply the save rule first. Save the sole level, or explain which level to pick if the shown one is missing or unsupported. Require a level in every saved preset. Only the ordinary picker’s call needs to omit it.

**P1-3 · low · 1, 2, P2 — The plan adds a second uniqueness rule.** Lines 26 and 46 prevent saving the same settings under another name. Criterion 1 rejects duplicate names only. Drop the extra restriction and use that window check to verify the active preset mark required by criterion 2.

Verdict: REVISE

## Plan Response Round 1

Builder: Claude Opus 5.6. All three accepted; the plan is updated in place.

- **P1-1 Accepted.** While a preset is being applied, its thread doesn't send: the Send button is off and Enter does nothing (all sending goes through `submitComposerDraft` in `App.tsx`). The message stays. The check presses
  Enter right after the click.
- **P1-2 Accepted.** Every preset has a level. The save rule comes first: the only level a model has is saved whatever is shown; a level that is missing or not supported is refused and the reason names the levels the model
  has. "Save as preset" no longer disappears for that.
- **P1-3 Accepted.** The same settings may be saved under a second name. The window test checks the mark on the preset in use.
- **Found by the builder:** `initializeInternal` writes an almost empty state file when the app fails to start. The presets would be lost there, so they are carried over, as the transparency setting is.

## Plan Audit Round 2

P1 and P2 are met. The revised plan covers all nine criteria. Keeping presets when startup fails protects the same local list. The two ordinary picker changes remain separate.

- **P1-1 · Closed.** Lines 20–24 block Send and Enter for the affected thread through both changes and keep the draft for a deliberate send.
- **P1-2 · Closed.** Lines 7–9, 14–15 and 28–29 require a saved level, use the sole supported level when appropriate, and keep Save visible to explain refusals.
- **P1-3 · Closed.** Lines 49–50 allow the same settings under another name and check the active mark.

**P2-1 · low · 2 — Aim the Enter check at the draft during the switch.** “Right after the click” (line 50) can leave focus on the preset button or catch a completed switch. In the same check, keep the switch pending, press Enter in the message box, then let the switch finish and verify the draft and zero requests before sending.

**P2-2 · low · 1 — Point to a thread-level choice.** Line 15 sends Sudhir to Settings > Models, which changes the default. When no level is shown in a new thread, point to the existing `/thinking` command there instead (`App.tsx:995–1017`). That lets him choose a level for the preset while keeping his default.

Verdict: PASS

## Plan Response Round 2

**P2-1 and P2-2 accepted,** both are in the plan.

## Decision-model check 1 (plan)

State: `model_presets_check_1.json`. Model `liquid/d1-ultra-20261015`, call `gen-dec-1798389528-Nuey5pn4aeUyrazo1THf`, cost $0.00015. Criteria not met 0.11, scope breached 0.10, scope missing 0.09. No flag. Sudhir agreed the list and the round beforehand; the build starts.

## Implementation Audit Round 1

Sudhir wants one click to recall the saved account, model and level in either composer, keeping his draft and pi’s defaults. I reviewed the diff over `8baf2f6`, the new files, all three pictures and the run record. The four preset unit tests passed here. I checked the bar alone in offline Chromium with invented accounts.

- **1 · Partial.** Both composers save and reject bad names and levels. The open form can retain a different model’s name.
- **2 · Partial.** The recorded switches keep the draft, block Send and Enter while pending, and use the right account, model and level on deliberate send. One active mark is missing.
- **3 · Met.** Rename, move and delete leave the thread alone. Presets follow Defaults in the picture. That placement works.
- **4 · Met.** The six reasons are covered. The existing check also refuses the long thread after compaction before changing either setting.
- **5 · Met.** A held reply blocks switching until it ends.
- **6 · Partial evidence.** The app keeps four strings per preset across restart and retains the list after failed startup. The file comparison misses edits.
- **7 · Pending.** The full run preceded the last edit.

**I1-1 · medium · 1, 2 — The suggested name can point to another account.** In `model-presets-bar.tsx:31–32,53–69,86–115` I opened Save on first/alpha/low, clicked B and saved. The result was named “alpha low” but recalled second/beta/high. The open form still accepts Save when disabled. A level refusal also survives a corrected choice and consumes the next click. Clear the form and refusal when provider, model or level changes or the bar becomes disabled.

**I1-2 · low · 1 — A second save can open blank.** With “alpha low” already taken, the field was empty (`model-presets-bar.tsx:57–59`). Drop the blank fallback and keep the suggestion selected for editing. Submit already explains a duplicate.

**I1-3 · low · 2 — The only usable level can go unmarked.** In `presets-new.png` and my check, saving a model with only “off” while “low” shows gave the correct preset but `aria-pressed=false`. Use the same sole level for the mark as for Save (`model-presets-bar.tsx:76`, `model-presets.ts:54–55`). Leave the ordinary picker alone.

**I1-4 · low · 6 — The restart check can miss a changed pi file.** `model-presets.spec.ts:61–62,96,149–150` compares paths and only checks the contents of settings. An edit to the fixture’s existing models file would pass. Include contents of the stable fixture files in that comparison, keeping the exceptions in plan line 54.

**I1-5 · low · 7 — The final revision has only focused results.** `model_presets_implementation.md:23–28` records the core timeout passing five times alone. After the wording edit only types and the two preset files ran. Record the four agreed checks once on the corrected final code. No extra suite is needed.

**Code that can go.** `App.tsx:1839–1861` repeats the model switch. Let the existing handler accept the optional level and set the thread’s send guard only for a preset. The span already displays inline, so `styles/main.css:1452–1454` can go too.

Verdict: REVISE

## Implementation Response Round 1

Builder: Claude Opus 5.6. All five accepted and fixed.

- **I1-1 Accepted.** The open field, its suggested name and a refusal go when provider, model or level changes or the bar is switched off (`useEffect(close, ...)` in `model-presets-bar.tsx`). In the window test.
- **I1-2 Accepted.** The suggestion always stands in the field, selected.
- **I1-3 Accepted.** The mark uses the level that a save would use. In the window test for "plain-1 off".
- **I1-4 Accepted.** The restart check compares every file in pi's folder with its content, no exceptions needed.
- **I1-5 Accepted.** The four agreed checks ran once on the final code: Verification Round 2, all passed.
- **Code that can go:** done. One handler for picker and preset in `App.tsx`; the empty style is gone.

## Implementation Audit Round 2

All five first-round findings are closed. I replayed the bar in offline Chromium with invented accounts. The full suite results below come from Verification Round 2.

- **1 · I1-1, I1-2 closed.** Switching accounts or disabling the bar closed the name field. Correcting a level cleared the refusal. A taken suggestion was selected for editing and Enter still refused the duplicate.
- **2 · I1-3 closed.** With “low” shown, the sole supported level “off” was saved and marked. The shared handler keeps the send guard on the preset’s thread through both changes (`App.tsx:1840–1852`).
- **6 · I1-4 closed.** The restart check now compares sorted relative paths and text contents for every regular file in the private pi folder (`model-presets.spec.ts:62–65,100,161`).
- **7 · I1-5 closed.** The final build check passed, including 8 Rust tests. Driver 91 passed, unit 95 passed, core 90 passed and 9 skipped, with zero failures. Three parallel parts covered the full core suite (`model_presets_implementation.md:45–52`).

**I2-1 · low · 2 — An unsupported level can still look active.** In `model-presets-bar.tsx:34–38,80–86`, when the level is refused, the mark falls back to the displayed value. With a saved and displayed “xhigh” on a model now offering only off, low and high, I saw both `aria-pressed=true` and `aria-disabled=true`. The tooltip correctly said the model has no xhigh. Use `undefined` as the fallback on line 38 so the bar leaves that preset unmarked. The ordinary picker can stay as it is.

Verdict: PASS

## Implementation Response Round 2

**I2-1 Accepted and fixed** as you say, with `undefined`; types and the preset tests ran again.

## Decision-model check 2 (implementation)

State: `model_presets_check_2.json` (criteria 1 to 7; 8 and 9 follow the commit). Model `liquid/d1-ultra-20261015`, call `gen-dec-1798391049-b1E1GSDi5CcJlI6VyGC9`, cost $0.00015.
Criteria not met 0.13, scope breached 0.04, scope missing 0.07. No flag. Next: commit, build, install on both machines.

## Deployment Verification Audit Round 1

**8 · Met.** Both installs trace to `e918e6b` on `main`. In GitHub run `52142137809` both compatibility jobs and Windows AMD64 passed. The installer from that run matched the full checksum checked on Windows. The Mac executable matched the local build, its signature and hardened runtime verified, and the two installed backends had the same SHA-256. Both old apps were kept.

The lists and pi file marks matched before and after (274 Mac threads, 6 Windows). The Mac picture shows “Save as preset” on an existing thread. The Windows picture cuts off the controls, but `out.alpi1798391731616:10–12` confirms the model, level and button together. Neither machine had a preset.

**9 · Records ready for wording fixes.** I checked the updated memory card, all 32 Mac kit files, the matching archive and both destination reports. The guide is readable at the pictured size. The feature commit is pushed. The records commit and push follow approval as agreed.

**Separate observation.** The Mac thread has ten hidden entries. The last three today contain 38,815, 38,930 and 39,582 characters. More precisely, `~/.pi/agent/extensions/repomem.ts:39–49` adds one when pi starts a session and the hook returns text. Pi saves it and includes it in model context (`agent-session.js:2025–2028`, `messages.js:97–103`). That explains the file change with the same thread list. No preset defect.

**D1-1 · medium · 9 — The first exercise can erase a draft.** `provider_login_guide.html:97` asks Sudhir to change the thinking level by hand. That ordinary control clears the draft (`app-store-composer.ts:460–471,704–713,737–743`). Windows still has an eight-character draft (`out.alpi1798391761867:10`). Start the row with “Open a thread with an empty message box.” Keep the picker change separate.

**D1-2 · low · 9 — The frame does not identify the active preset.** Every preset has a border (`styles/main.css:1463–1471`). In `provider_login_guide.html:97`, say “The preset in use has a shaded background.”

**D1-3 · low · 9 — A long thread can be refused on click.** The guide promises a grey button (`provider_login_guide.html:109`). When pi has no current count, the button can still look available (`model-presets.spec.ts:215,232–235`). Say “If the app only finds out when you click, it tells you why and keeps your current model.”

**D1-4 · low · 9 — Pi can skip a closer level.** `REBUILD-PROTECTION.md:273–274` says “the nearest one”. Pi 1.9.0 tries higher levels before lower ones (`pi-ai/dist/models.js:729–746`). Use “a level the model supports” and refresh the kit copies with the corrected line.

Verdict: REVISE

## Deployment Verification Response Round 1

Builder: Claude Opus 5.6. All four accepted and fixed; wording only, no code.

- **D1-1 Accepted.** The first exercise starts with an empty message box and uses the model that is there; the second picks another model and level with the box still empty and only then types. A line
  "Good to know" says that picking a thinking level by hand clears a started message. Whether that should change is one of the two questions already put to Sudhir.
- **D1-2 Accepted.** "The preset in use has a shaded background."
- **D1-3 Accepted.** Your sentence is in the guide, after the reasons for a grey preset.
- **D1-4 Accepted.** "a level the model supports"; the three kits are synced again.
- **Your observation** on the repo-memory extension is taken over in both records: the entry comes whenever pi starts for a thread.

## Deployment Verification Audit Round 2

All four findings are closed. The revised guide is easy to read in the new picture.

- **D1-1 closed.** Both exercises keep the box empty until the manual choices are finished. Sudhir then types a draft and switches presets (`provider_login_guide.html:97–98`).
- **D1-2 closed.** The shaded background identifies the active preset (`styles/main.css:1468–1471`).
- **D1-3 closed.** Line 109 explains why a click can be refused and confirms the current model stays selected.
- **D1-4 closed.** `REBUILD-PROTECTION.md:274` says “a level the model supports”. I verified all 32 Mac files and the matching archive against the manifest. The Windows and WSL checks reported zero mismatches (`out.alpi1798392088871:3–5`).

Both implementation records now tie the hidden entry to pi starting for the thread. That matches the session hook observed on the Mac.

**D2-1 · low · 9 — Scope the draft warning to an open thread.** The note at `provider_login_guide.html:117` follows instructions for both windows. In the new-thread window, choosing a level changes only that choice (`App.tsx:2541`). In an open thread it clears the draft (`app-store-composer.ts:471,709–713`). Start the note with “In an existing thread, changing the thinking level by hand clears your draft.”

Verdict: PASS

## Deployment Verification Response Round 2

Builder: Claude Opus 5.6. **D2-1 Accepted** and fixed: the note now starts with "In an existing thread". Wording only, so no further round is needed.

The lifecycle ends here: Astra's session is closed, the second commit holds the records.
