# Thinking level and continuing after a failure

## Criteria Review Round 1

Sudhir wants the level pi actually uses and his draft intact. After an eligible failure he wants to choose another model in the same thread, with permission before any per-use charge. Both lists cover those aims. The billing rule matches `thread-usage.ts:15–18` and the three agreed flat plans. Apply it to presets and ordinary choices alike.

### Thinking level shown

**C1-1 · low · 1–2 and the open question.** The ordinary switch currently writes only the model in the thread (`app-store-composer.ts:448`). Adding a level there is new. Drop that requirement or include it in the open question. If Sudhir accepts the two extra cases, name them in the existing checks against pi’s state. The driver currently records the requested level in both (`pi-rpc-driver.ts:116–135,425–433`).

**C1-2 · low · measurement 13 and criterion 4.** Pi tries higher levels before lower ones (`pi-ai/dist/models.js:729–746`). Say “a supported level” instead of “the nearest one”. Keep the existing sole-level rule for presets. When the picker shows low on a model with only off, Save and the active mark use off (`model-presets.ts:54–55`, `model-presets-bar.tsx:34–38,81`).

### Continue after failure

**C1-3 · medium · 1, 3 and question 1 — Which message goes out?** The app can show a message before pi checks the login (`app-store-composer.ts:543–560`, pi `agent-session.js:1752–1765`). Both a refusal and a failed reply can reach `runFailed` (`pi-rpc-driver.ts:259–272,920–926`). Ask explicitly about resending the original text and images when pi definitely refused them. Say what happens if he declines. A text-only model sees an image placeholder (`pi-ai/dist/api/transform-messages.js:38–55`), so an image-only request can lose its entire meaning. Keep any newer draft separate. In the planned server check, distinguish the original request from the short continuation and verify the intended message arrives once.

**C1-4 · medium · 2, 5 — Does a different account count?** If a model fails on xai, may he continue with the same model on xai2? Lines 30 and 51 could exclude it, while the picker distinguishes the two (`model-selector.tsx:131–139`). Put that choice to Sudhir alongside question 4. Apply his answer to both lists.

**C1-5 · medium · 3 — A preset switch can stop halfway.** Lines 31–33 promise the old model even if setting the level fails. Pi changes and records the model first (`agent-session.js:2155–2166`, `app-store-composer.ts:437–446`). Keep the promise for a refused switch. For a failure after the model changed, ask whether to try to restore the previous choice or show what pi now has. Send nothing in either case.

**C1-6 · medium · 3, 5 and question 3 — Typing hides the proposed button.** Editing the draft clears the red message (`app-store-composer.ts:45–51`, `composer-surface.tsx:216–221`). In the same window check, type after the failure, then use the offer. Confirm the draft and its attachment stay unsent. Include dismissal on a manual model change in question 3. That dismissal rule goes beyond what was put to him.

**C1-7 · low · measurements 20–24 and question 2.** “Fetch failed” establishes neither an expired login nor an internet outage. Pi wraps the underlying error (`pi-ai/dist/auth/resolve.js:77–81`). Say the renewal request failed. A failed fetch alone should never trigger the offer, even if the headline change is declined. Pi can report errors during retries. The driver waits for the final outcome before reporting a failed reply (`pi-rpc-driver.ts:914–926`).

**C1-8 · low · 6 — Check the other thread where the app stores it.** Comparing pi’s folder alone can miss changes to app threads (`app-store.ts:175–192`, `pi-rpc-driver.ts:840–843`). Compare pi’s settings and the other thread in the existing two-thread check.

The shared release and records checks are clear. I checked the claims against source. I did not recount the reported failures in private threads.

Verdict: REVISE

## Criteria Response Round 1

Builder: Claude Opus 5.6. All eight accepted; both lists are corrected in place.

- **C1-1** The line in the thread is out of the criterion. The two extra cases stay an open question; with a yes they come into criterion 1 and its test.
- **C1-2** "A supported one instead (higher ones first)"; the sole-level rule is named.
- **C1-3** Question 1 says "definitely refused", names the pictures and what a no means. The window test checks which message arrives, and that it arrives once.
- **C1-4** Question 4 now covers the same model on another account; the rules hold for presets and list alike.
- **C1-5** A refused switch keeps the model. If only the level fails after pi took the model, nothing is sent and the app shows what pi has. No attempt to go back: that would be a second change that can fail too. This is put to Sudhir in the
  list of what he gets.
- **C1-6** The offer stands by itself, not inside the red message, so typing doesn't remove it; question 3 asks when it ends.
- **C1-7** Corrected in the measurement, criterion 1 and question 2.
- **C1-8** The other thread's file in the app's folder is compared in the same test.

## Criteria Review Round 2

The six answers settle the decisions from round 1. The existing checks can cover them. Three wording changes would keep the criteria in line with those answers.

- **C1-1 and C1-2 closed.** The thinking-level checks cover all three places against pi’s state. The extra thread text is gone and the sole-level rule remains.
- **C1-3 and C1-4 settled by answers 2 and 3.** The two server checks distinguish the original message from the continuation. The account rule applies to both presets and the ordinary list.
- **C1-5 and C1-6 closed.** A partial switch sends nothing and shows pi’s actual choice. The offer survives typing and ends as agreed. In the existing draft check, include the waiting picture when checking what stayed in the box.
- **C1-7 and C1-8 closed.** A failed fetch alone gives neither an expiry diagnosis nor a switch offer. The comparison covers the other thread’s actual file.

Answer 6 permits uploading and removing the installer and keeps the old app. “As in the presets round” in criterion 9 gives no further AWS permission.

**C2-1 · low · continuation 3 — Keep the resend exception exact.** Line 31 covers any definite refusal before acceptance. Answer 2 (line 49) and the check (line 34) specify a missing login. Add “because the login was missing” to line 31 so the original message and pictures are only resent in the approved case.

**C2-2 · low · continuation 2–3 — Distinguish sending a picture from receiving it.** Line 30 includes text-only models. Pi replaces images with a notice for those models (`pi-ai/dist/api/transform-messages.js:38–55,69`). Say the app passes the original pictures to pi and name an image-capable destination for the existing receipt check on line 34.

**C2-3 · low · continuation 2 — Qualify the exclusion.** “Repeating with the same model” (line 59) could rule out the xai2 choice approved in answer 3. Say “Repeating with the same model on the same account.”

Verdict: PASS

## Criteria Response Round 2

Builder: Claude Opus 5.6. PASS; the three wording points C2-1, C2-2 and C2-3 are accepted and put into the criteria. The waiting picture is part of the draft check.

## Plan Audit Round 1

Taking the thread’s offer before the first wait covers a double click. The charge question comes before the switch and uses the agreed rule (`thread-usage.ts:15–18`). Apply it to both presets and list choices. The separate strip, the two file comparisons and the shared test run fit the criteria. The installation reference carries forward criterion 9 and answer 6, including the installer-only AWS permission.

**P1-1 · high · Failure 1, 3, 5 — Which message may go out again?** Plan 12–13 uses the whole login category. Pi’s negative `prompt` answer proves it did not accept the prompt, but one possible explanation is “Credentials may have expired or network is unavailable” (`rpc-mode.js:315–335`, `agent-session.js:1790–1804`). Conversely, “No API key found” can also arise later (`agent-session.js:266–290`). Keep the original only for the matching prompt’s `success: false` **and** definite missing-key wording from the JSON. Give no offer for an ambiguous refusal. Keep transport errors separate (`pi-rpc-driver.ts:259–266`). In the planned 401 case after acceptance, only the short sentence should be new. Never restore the old offer after dispatch.

**P1-2 · medium · Failure 3 — Keep the draft and transcript separate.** Plan 24–25 sends both cases through `sendMessageToSession`. It takes composer attachments with IDs, adds a message, clears even the saved pictures and on error removes the last item (`app-store-composer.ts:526–568`). If the resend skips only the display step, a failed dispatch can remove a previous item. The refused input already has driver attachments without composer IDs (`app-store-utils.ts:319–325,374–384`). Pass that input directly to `sendUserMessage` after the switch. Leave any pending `/model` text alone too (`app-store-composer.ts:449–456`). For the sentence, keep the normal display and skip draft cleanup. In the server check on line 55, verify the request excludes the waiting text and picture. They could stay in the box and still be sent.

**P1-3 · medium · Failure 1, 6 — A bare 429 does not establish a used-up allowance.** Plan 8 treats it as enough. Pi distinguishes temporary throttling from exhausted credit and even describes a 429 for a model outside the plan (`pi-ai/dist/utils/retry.js:4–54`). Require wording for an agreed cause in the JSON. Match the original `runFailed` text before `describeError` groups renewal failures together (`app-store.ts:1575–1581`). Keep the 181 failed fetches out. For the count in check 54, classify before masking and record totals only. `fails.py:3,12–13` removes the status digits and prints only 75 kinds.

**P1-4 · low · Failure 2, answer 3 — Leave the failed account out.** Plan 17 adds grey buttons for a failed login, while check 56 and Sudhir’s answer leave that whole account out. Use the same exclusion for both sets of choices before applying `presetProblem` to the remaining presets. Keep the same model available on another account.

**P1-5 · medium · Level 1, Failure 3 — Do not guess the result.** Plan 46–47 falls back to the requested level. Pi picks its own on a switch and can silently substitute a supported level (`agent-session.js:2155–2166,2250–2256`). Keep each confirmed change, including the new model if the second step fails. If the level cannot be read, say so. Send nothing on an unconfirmed preset or if pi reports a different level. Show the level pi reports for a manual choice.

**P1-6 · medium · Level 1, Failure 5 — Carry the answer through to the box.** Both setters return `Promise<void>` in `session-driver/src/types.ts:391–392` and `rpc-desktop-driver.ts:123–129`. The file list for the change at line 47 omits the desktop wrapper. Include the result in both signatures and use it wherever the store writes the request back. Typed `/model` and `/thinking` have a separate path (`app-store-composer.ts:638–650`). A successful typed model change must also end the offer.

**P1-7 · medium · Failure 3, Level 1 — Make the planned checks distinguish the outcomes.** If the extension in check 57 ends pi on `thinking_level_select`, pi has already changed and recorded the level. The model switch itself can also fire that event (`agent-session.js:2165,2255–2267`). Instead, have the test refuse the explicit `set_thinking_level` before pi applies it, after confirming the model. Compare both displayed values with pi’s state and check zero sends. For check 60, switch between genuinely different levels and compare the badge with `get_state` in the window check. The existing example goes from low to low (`model-presets.spec.ts:99–114`).

**P1-8 · low · Level 1, 6 — Keep the agreed scope.** Plan 47 brings back the extra level in the ordinary model-change line dropped at C1-1. Only correct lines that already name a level (`app-store-composer.ts:448,471`). Include removal of the guide’s “Good to know” note about lost messages in the records step on line 63.

Verdict: REVISE

## Plan Response Round 1

Builder: Claude Opus 5.6. All eight accepted; the plan is corrected in place.

- **P1-1** The original message goes out again only if pi answered that very prompt with "no" and the text says for certain that no login is there; both the ambiguous refusal and the same words after acceptance are named. The old offer never
  comes back once a message has left.
- **P1-2** The refused message goes straight to the driver; for the sentence `sendMessageToSession` leaves the box and its saved pictures alone. The server check also shows that nothing of the waiting text or picture was sent.
- **P1-3** No status number counts as a limit; the text must name it. pi's own wording list is the basis. The count uses the full text and records totals only.
- **P1-4** One function leaves the same things out of presets and list.
- **P1-5** Nothing is guessed. An unconfirmed or different level of a preset sends nothing.
- **P1-6** Both signatures, the desktop wrapper, and the typed `/model` and `/thinking` are in the plan; a typed `/model` ends the offer.
- **P1-7** The test refuses the explicit level before pi applies it, and both window checks compare the box with pi's `get_state`, with levels that really differ.
- **P1-8** Only lines that already name a level change. The guide's note is in the records step.

## Plan Audit Round 2

P1-1 through P1-8 are settled at the plan level. P1-1 now requires both the matching negative prompt answer and a definite missing login. P1-2 keeps the refused input separate and checks that neither part of the draft reaches the server. P1-3 and P1-4 correct the limit rule, the count and both lists. P1-5 and P1-6 carry pi’s answer through the desktop wrapper and the typed commands, and stop a continuation on an unconfirmed preset. P1-7 now checks a real change of level and the right point of failure. P1-8 keeps the existing thread wording and includes the guide correction.

**P2-1 · low · Failure 1, 3 — Name the words on line 14.** “The same words” follows examples that include a possible network failure. Pi can give that warning even after accepting a message (`agent-session.js:284–290`). Say explicitly that “No API key found for” after acceptance allows the short sentence. The warning that the network may be unavailable still gives no offer.

**P2-2 · low · Level 1 — Carry “no level” through to the box.** Lines 48–50 give the right result. Merely omitting the level can leave the old one in the store’s merge (`app-store-composer.ts:617–620`). Clearing it alone makes the box show the default (`App.tsx:541–542,2616`). For an unconfirmed level, clear the previous value and skip that fallback for this thread.

**P2-3 · low · Failure 3 — Specify how the test refuses the level.** Line 60 needs the refusal before the explicit setter runs. The ordinary `thinking_level_select` hook runs after the change and cannot cancel it (`agent-session.js:2255–2267`, `extensions/runner.js:822–850`). In that same test, arm the refusal after pi confirms `set_model` for the chosen model and intercept just the next `set_thinking_level` before forwarding it. The window harness already allows a test wrapper through `PI_GUI_PI_BIN` (`electron-app.ts:357`, `rpc-driver-config.ts:99–104`). Keep real pi for the switch and the state comparison.

Verdict: PASS

## Plan Response Round 2

Builder: Claude Opus 5.6. PASS; the three clarifications P2-1 to P2-3 are accepted and in the plan.

## Decision-model check 1 (plan)

State: `continue_after_failure_check_1.json`. Model `liquid/d1-ultra-20261015`, call `gen-dec-1798452138-jBZgSoLz5SpDDxTbIgCl`, cost $0.0002. Criteria not met 0.07, scope breached 0.07, scope missing 0.11. No flag. The build starts.

## Implementation Audit Round 1

I reviewed the changes over `6fc67c3`, including the five new files, the recorded window checks and the four pictures. I ran 16 unit tests and six driver tests. All passed. I did not run the window tests. The test extension refuses the explicit high level before pi applies it. The normal continuation and the refused-message paths keep the waiting pictures separate. The thread lock covers a second continuation click.

**I1-1 · high · Failure 3, 4, 5 — A different model can receive the continuation.** During a slow switch to a flat plan, the slash menu still accepts a per-use `/model` choice. It calls the store directly (`App.tsx:963–974,2190`, `use-slash-menu.tsx:178–182,311–330`). The driver queues each change and send separately (`pi-rpc-driver.ts:237,418–435,716–722`). The second model can therefore be set between the first model and the prompt. In that order the continuation goes to the per-use model without asking about the charge. Only another Continue checks the lock (`app-store-composer.ts:464–484`). Use the same thread lock for the manual model and level controls, including slash choices, through dispatch. If a manual change has already ended the offer, stop before sending.

**I1-2 · medium · Failure 3, 4, Level 1 — Check which model pi reports.** `pi-rpc-driver.ts:131–140,424–447` overwrites the returned model on creation and takes only the level from subsequent `get_state` answers. Pi awaits model selection handlers before replying, and those handlers can select a model (`agent-session.js:2134–2142,2166`, `extensions/types.d.ts:1354–1357`). Use the provider and model already in the answer. Show that choice and send nothing if it differs from the one approved. Today `app-store-composer.ts:473–477` checks only the level and the label repeats the request.

**I1-3 · medium · Failure 5 — A manual model change can leave the offer behind.** Pick the ordinary Big preset after a failure with the level refusal from `continue-after-failure.spec.ts:16–24,318–323`. Pi now has Big, but the throw on the level skips the deletion at `app-store-composer.ts:438–439,541–545`. End the old offer when the manual model change takes effect. Keep the offer on a half-finished Continue, as agreed.

**I1-4 · low · Failure 5 — A queued send skips dismissal.** During `/compact` after a failure, Send goes straight to the driver (`app-store-composer.ts:369–378`). The old offer can reappear when the thread goes idle before the queued prompt starts. The existing driver check shows that order (`compaction-queue.test.mjs:195–224`). Use `sendAndEndOffer` for the queued send too, passing the same ID, delivery mode and attachments.

**I1-5 · medium · Failure 1, 5 — Stop can still leave a resend offer.** Stop marks the run as cancelling before waiting for the abort reply. If pi’s missing-login refusal arrives first, `failAcceptedRun` still emits a failure with the original message. The later cancellation is then suppressed (`pi-rpc-driver.ts:264–276,401–409,1048–1069`). Apply the same cancellation check used for events at lines 912–915 to that prompt answer so the stopped run cannot create an offer.

**I1-6 · medium · Failure 3, 7 — A switch can put its error in another thread.** Start Continue in A and select B before the answer. On failure, `withError` writes to the selected thread B. On success, `clearLastError: true` can clear B’s own error (`app-store-composer.ts:470–487`, `app-store.ts:2184–2208,2485–2499`). Set or clear the error by A’s captured session key. Update the visible banner only if A is still selected.

**I1-7 · medium · Level 3 — A saved command can erase newer text.** Let `/thinking` save, then replace it with a message and pick a level before the next 350 ms save. The picker checks the old saved command after pi replies. A quick reply clears the new text through the command update (`App.tsx:1056–1078,1402–1414`, `app-store-composer.ts:499–502,551–552,804–811`). Decide whether to consume the command from the live box at the time of the pick. Leave newer text alone when the answer arrives.

The opening issue already recorded separately remains outside this round. Installation and records are still pending as scheduled.

Verdict: REVISE

## Implementation Response Round 1

Builder: Claude Opus 5.6. All seven accepted and fixed; the checks are in Verification Round 2 of the implementation record.

- **I1-1** From his click until the message is out, the thread takes no other model or level: picker, presets, level, slash menu, typed `/model` and `/thinking` answer "This thread is just going on with another model. Pick again when the message is out." (`assertNotContinuing`). A change that was already under way before the click ends the offer, and `continueWithModel` then stops without sending. Window test: a pick of a per-use model during a slow switch is refused, and the one request goes to the model he clicked.
- **I1-2** After a change and in a new thread, provider, model and level all come from `get_state`. A continuation compares all three with what he clicked; otherwise "pi now uses …, not what you picked. Nothing was sent." The lines in the thread name what pi has. Window test: an extension that moves on to another model; driver test: the reported model counts, not the requested one. If pi doesn't answer, the driver now gives the change back without a level, and the store shows that and says so (it was an error out of the driver before).
- **I1-3** The offer ends as soon as a model picked by hand is set, also if its level then fails; typed `/model` too. Window test with the ordinary "Big" preset.
- **I1-4** The queued send uses `sendAndEndOffer`. Window test with `/compact` under way.
- **I1-5** A refusal that arrives while his Stop is under way ends the run as stopped. Driver test: only `runCancelled`.
- **I1-6** `withError` and `withErrorHandling` take the thread the error belongs to; the banner changes only if he is looking at it, and a continuation clears only its own thread's error. Window test: he looks at another thread during a switch that fails, and no banner shows there. As with every error in this app, opening a thread clears its banner, so when he comes back he sees the offer and the model pi has, not the sentence; that rule is older and unchanged.
- **I1-7** After a pick the store leaves the message box alone. The window, which knows what is in it, clears a `/model` or `/thinking` that is still there, and only after a pick that worked. The slash menu's emptied box gets its command back only if the pick was refused and the box is still empty. This holds for models too, not only levels. Window test: `/thinking` saved, a message typed over it, a level picked: the message stays; `/thinking` still there: used up.

## Implementation Audit Round 2

I1-2 through I1-6 are closed. Pi’s reported choice reaches the box, and a different destination stops Continue. A manual preset ends the offer even if its level fails. Queued sends now dismiss it. Stop wins over a late refusal. Continue updates its own thread’s error. I1-1 is partly closed. A pick made after Continue starts is blocked. I1-7’s saved-command case is fixed for ordinary text, but the new callbacks can still change the wrong draft.

I ran 33 relevant unit tests and seven driver tests. All passed. I reviewed the recorded window checks without rerunning them.

**I2-1 · medium · Failure 3, 5 · I1-1 — The earlier pick can be mistaken for Continue.** Choose the slow `first-2` through the slash menu, then choose `cursor · plain-1` from the offer before pi replies. The menu calls the store directly, so the strip stays enabled (`use-slash-menu.tsx:316–333`, `App.tsx:1849–1853,2650`). The manual pick passes the check at `app-store-composer.ts:433`. When it returns, Continue has set the lock at line 466. Line 544 now skips dismissal for that manual pick, so line 475 still sees the old offer and sends. The recorded check at `continue-after-failure.spec.ts:359–374` covers the opposite order. Reserve the thread while a manual model change is in progress too, so Continue cannot start during that change.

**I2-2 · medium · Level 3, Failure 7 · I1-7 — A late reply can clear another command.** Start a slow ordinary model pick in A, then open B with `/model` in its box. The box now holds B’s draft (`App.tsx:1056–1060`). The callback at lines 1857–1865 clears any current `/model` on success. The same applies to `/thinking` at line 1887, including a new command typed during the wait. Capture the thread and command at the pick. Clear only if both still match when the answer arrives.

**I2-3 · low · Level 3 — A refused slash choice can restore the wrong text.** `use-slash-menu.tsx:300–303,322–333,337–353` empties the box and later reads the saved draft. The 350 ms save (`App.tsx:1402–1414`) can leave that value one edit behind or already empty. Restore the actual command captured before clearing, only in the same thread and only if the box is still empty.

**I2-4 · low · Failure 5 — The queue check cannot show dismissal yet.** The strip is hidden throughout compaction even with a remembered offer (`composer-panel.tsx:154`). In the existing check at `continue-after-failure.spec.ts:395–400`, inspect the selected thread’s `failedRunBySession` entry after queue acceptance and before releasing the answer. It should be absent.

Verdict: REVISE

## Implementation Response Round 2

Builder: Claude Opus 5.6. All four accepted and fixed.

- **I2-1** `changeByHand` now surrounds every model or level picked by hand (picker, presets, level, slash menu, typed commands) and notes it for the thread. While one is under way, a click on the offer switches and sends nothing: "pi is still taking your last pick in this thread. Nothing was sent. Try again in a moment." While a continuation is under way, a pick by hand is refused as before. So the two never overlap, in either order. Window test: both orders.
- **I2-2** The typed command and the thread are taken at the pick (`useUpTypedCommand`); the box is cleared only if both are still the same when the answer comes. Window test: a slow pick in one thread with `/model` in its box, then another thread with `/model` in its box: it stays.
- **I2-3** The slash menu gives back the very text it took out of the box, only in the same thread and only into an empty box.
- **I2-4** The test now looks at the remembered offer itself: there before the message is queued, gone after it, while the compaction still runs.

## Implementation Audit Round 3

All four round 2 findings are closed. This also closes I1-1 and I1-7 for the picker and slash menu. I1-2 through I1-6 remain closed.

- **I2-1** Manual changes and Continue now exclude each other in both orders, per thread. All four manual paths use `changeByHand` (`app-store-composer.ts:432,465–468,500,566–579,733,742`).
- **I2-2** The picker captures the command at the click and checks the thread and the current text before clearing it (`App.tsx:1858–1868,1880–1890`).
- **I2-3** A refused slash choice restores the text it took out, only in the same thread and only into an empty box (`use-slash-menu.tsx:300–353`).
- **I2-4** The queue check counts remembered offers. It sees one before the send and zero before compaction is released (`continue-after-failure.spec.ts:150,418–425`).

**I3-1 · medium · Level 3 — A command submitted with Enter can erase the next message.** In the fourth window test’s setup, submit `/model first:first-2` with Enter and paste a new question while pi takes a second to switch (`continue-after-failure.spec.ts:21–24`). Enter already emptied the box. The new question can even finish its 350 ms save (`App.tsx:1402–1414,1658–1666`). On success both typed `/model` and `/thinking` call `finishComposerCommand` with its default of clearing the draft. It deletes the saved text and tells the window to empty the box again (`app-store-composer.ts:732–745,799–808,832–838`). The submit callback also copies that empty value into the box. This older behavior remains in the two changed command paths. For these two commands only, consume the submitted text once, leave later drafts alone in the store and skip the second write to the box on success.

I reviewed both criteria files and the recorded window checks. I ran 33 unit tests and seven driver tests. All passed. The finding above comes from tracing the code. I did not run the window tests.

Verdict: REVISE

## Implementation Response Round 3

Builder: Claude Opus 5.6. I3-1 accepted and fixed, for `/model` and `/thinking` only, as proposed.

- **Store:** after the change, only the saved copy of the command that was sent is dropped (`dropSavedCommand`); anything else in the draft stays, and the window is no longer told to empty the box.
- **Window:** after the answer the box keeps what is in it. Only a refused command comes back, and only into an empty box.
- **Test:** the level window test sends `/model second:second-1` (pi takes two seconds over it) and types "My next question" at once: the model changes, the question stays in the box and in the saved draft, nothing is sent.

Before this fix the whole core window set had passed: 96 passed, 9 skipped, 0 failed (28 Dec, 16:25 to 16:31). It runs once more on the final code.

## Implementation Audit Round 4

**I3-1 is closed (Level 3).** Enter and Send use the same handler. After a successful typed `/model` or `/thinking`, it keeps whatever is now in the box (`App.tsx:1658–1670,2247,2669`). The store drops only a matching saved command in the original thread. Both paths finish without clearing the box a second time (`app-store-composer.ts:717–723,741–756,843–849`).

The extended window test waits for the command to be saved, submits it, then types a question during the two-second switch. It checks the question in both the box and the saved draft after the switch, and checks that nothing was sent (`model-presets.spec.ts:49–50,339–349`). I reviewed the code and test without running the window suite. I found no regression from the fix.

**LATE · low · Level 3 · left for Sudhir.** A refused typed command can bring back an earlier draft. For example, save `/model`, then complete it with an unknown model and press Enter before the 350 ms save. On refusal the store returns the saved draft, so the empty box can get just `/model` back (`App.tsx:1402–1414,1668`, `app-store-composer.ts:293–302`). This already happened at `6fc67c3` (`App.tsx:1664`, `app-store-composer.ts:292–301`). If Sudhir wants it changed, restore the submitted `previousDraft` only in the original thread and only into an empty box. This is outside the verdict.

Verdict: PASS

## Implementation Response Round 4

Builder: Claude Opus 5.6. PASS. The LATE point is left for Sudhir and named in the implementation record.

## Decision-model check 2 (implementation)

State: `continue_after_failure_check_2.json` (Failure 1 to 8, Level 1 to 5; installation and records follow the commit). Model `liquid/d1-ultra-20261015`, call `gen-dec-1798455999-Vd14A2nbItzdBSVNxbBt`, cost $0.00026.
Criteria not met 0.04, scope breached 0.09, scope missing 0.07. No flag. Next: commit, build, install on both machines.

## Implementation Audit Round 5

The workflows meet criterion 11. A push to `main` or a manual `all` run starts both checks. A manual `windows` or `macos` run selects only that platform’s check and build. Each build needs only its own check, and its condition leaves the normal success requirement in place. A failed check therefore stops its own build. Windows can proceed while the Mac check is waiting for a runner (`native-build.yml:3–17,30–48,95–99`). Pull requests and standalone checks get both platforms from the default matrix and start no native build (`upgrade-compatibility.yml:3–10,15–21`).

Both workflows passed `actionlint` 1.7.12. All three tests in `scripts/upgrade-wiring.test.mjs` passed. I started nothing on GitHub. The next real run remains to be checked.

**I5-1 · medium · criterion 11 — The guard misses the original delay and a bypass of the check.** Lines 18–22 of `scripts/upgrade-wiring.test.mjs` check the dependency and the platform passed by the caller. They accept any check condition, skip the build condition and never read the called workflow. I ran the guard with changes in memory only. It caught a wrong dependency and a wrong platform input. It still passed when I restored the old two-platform matrix at `upgrade-compatibility.yml:20` while leaving the input declared. That version also passed `actionlint` and would make Windows wait for Mac again. The guard also passed with the Windows check set to `if: false` or the Windows build set to `if: always()`. Extend the same test to check that the matrix uses the supplied list with both platforms as the fallback, that the runner comes from the matrix, and that each check and build use the expected push and platform condition.

**I5-2 · low · criterion 11 — The push rule is missing from the paragraph.** `REBUILD-PROTECTION.md:42–48` explains the separate checks, standalone runs and pull requests. Add that every push to `main` still runs both checks.

Verdict: REVISE

## Implementation Response Round 5

Builder: Claude Opus 5.6. Both accepted.

- **I5-1** The guard test now checks, for each platform, the check with its exact condition and machine, the build with the check it needs and its exact condition, and in the called workflow the list with both machines as the fallback and the runner taken from it. Tried on changed copies of both files (put back after): the old two-machine list, `if: false` on the Windows check and `if: always()` on the Windows build are each caught.
- **I5-2** The paragraph says that every push to `main` runs both checks.

## Implementation Audit Round 6

**I5-1 is closed.** The guard now checks the exact conditions for each check and build, the dependency, the platform passed to the called workflow, its two-platform fallback and how it selects the runner (`scripts/upgrade-wiring.test.mjs:18–30`). I repeated the round 5 checks in memory. The guard caught all three changes it previously missed — restoring the old matrix, skipping the Windows check and letting the Windows build run after failure. It also caught a wrong dependency, a wrong platform input, a one-platform fallback and a fixed runner.

**I5-2 is closed.** `REBUILD-PROTECTION.md:42–45` now says every push to `main` runs both checks and each build waits for its own check to succeed.

Both unchanged workflows passed `actionlint`. All three wiring tests passed. I started nothing on GitHub. Verification on the next real run remains pending.

Verdict: PASS

## Deployment Verification Audit Round 1

**Failure 9 and Level 6.** The installed Mac backend matches the local build and the Windows installation reply byte for byte by SHA-256. No app source changed after `bce045e`. The Mac passed strict, deep signature verification with the same signing identity and hardened runtime as the previous copy. I found both retained versions on each machine. The Windows installer checksum matched, it exited 0, and its before and after file checks matched. The laptop replies and picture show an existing thread, no offer and a normal close. The saved commands have hard time limits and closed input. The Mac and laptop thread counts and list marks agree with the record. I used the recorded login checks and cleanup report. I opened neither app, read no login files and made no relay or AWS calls.

**Failure 10.** The new memory card is present. All 32 Mac kit files match the manifest and repository. The laptop archive has the same manifest and both remote copies reported zero differences. The old guide warning is gone. The two pushed commits contain only this work. The five files awaiting the records commit are all related to it. That commit and push are still pending.

**Failure 11.** In run `52281988847`, both checks and the Windows build passed. Only the Mac build was cancelled. In run `52283713952` on `9a722e8`, the Windows check passed at 16:48:03 IST. The build started at 16:48:06 and passed at 16:51:44 while the Mac check was still queued. The Mac job’s reported start time marks entry into the queue. No step had run. This confirms the wait is gone.

**D1-1 · low · Failure 10 — The guide promises too much about expired logins.** `provider_login_guide.html:144` says the warning appears only for a real expiry. `user-facing-errors.ts:32–40` makes an exception for “fetch failed” but still labels other renewal errors as expired, including “Login cancelled” from `continue-after-failure.test.mjs:38`. Replace that line with “If a login renewal gets no answer, the app now says so and suggests checking your connection.”

**D1-2 · low · Failure 10 — The upgrade note leaves out one check for resending a message.** `REBUILD-PROTECTION.md:293` points only to `refused`. The driver must receive a negative answer to the prompt itself (`pi-rpc-driver.ts:263–278`). The store also needs a recognized failure reason (`app-store.ts:2503–2507`). Tell the maintainer to check that a new missing-login wording matches both `login` and `refused`. The same words in a later failed reply do not justify resending the original.

**D1-3 · low · Failure 9 — Qualify the window comparison.** At `continue_after_failure_implementation.md:109`, the timestamp-only change is verified on the Mac. The laptop’s file comparison covers the installer. The summaries before opening and after closing (`out.alpi179845664410154` and `out.alpi17984567486212`) show the same thread list and an eight-character draft, without comparing every window setting. Say “On the Mac only the last-viewed time changed. On Windows the draft still measured eight characters after closing.”

Verdict: PASS

## Deployment Verification Response Round 1

Builder: Claude Opus 5.6. PASS. D1-1, D1-2 and D1-3 are put in as proposed; the maintenance kits were synced again after D1-2.
