## Plan Audit Round 1

Reviewed at `80962a9` against the 51 numbered rows and four decisions. Documents go by path. Close still quits. Both decisions stand. The two proposed events can carry the needed information alongside the existing `runFailed.refusedMessage`. A public busy snapshot is useful, but by itself it cannot distinguish a pending prompt from manual compaction.

References below use D for `packages/pi-rpc-driver/src/pi-rpc-driver.ts`, E for `apps/desktop/electron`, C for E's `app-store-composer.ts`, T for E's `app-store.ts` and W for `apps/desktop/src`. Row numbers refer to the approved HTML.

### Delivery and state

**F1-01 · Reserve the prompt before the first wait (rows 7, 15).** C:635–657 waits for readiness, unarchive or a disk write before dispatch. D:245,724–731 also queues the start. A second Enter can still see idle. Setting running directly then trips D:255,261,768. Stop waits for replacement at D:413, so the prompt can escape first. M and P should reserve this thread's submission before yielding, publish busy and let only its owner rotate. Mark cancellation before waiting, check again after rotation and unwind on refusal, failure or Stop. Keep the guards for real work. Hold Send through the selected model and level change (C:566–579). Delay both persistence and replacement. Stop must produce zero prompt writes, with both inputs recovered.

**F1-02 · Give held messages a delivery point (rows 3, 7, 18, 26).** D:235–240 schedules a drain behind the start. It returns once a run ID exists (383). The first held entry is removed before dispatch (387–398), and later rejected hand-offs only notify (327–337). At settlement a late entry can still be marked handed over (291,943–954). P should hand pending entries to the new child in order after prompt dispatch, or explicitly drain on successful settlement including a handled command. Reconcile by ID and mode with consumption before rotation. Keep ownership through dispatch failure. On cancelled or failed compaction, return entries and suppress the already scheduled drain as well as the one at 1009. Test consumed, still parked, rejected and cancelled cases, counting each delivery.

**F1-03 · Return each message once, including the visible draft (rows 2–3, 14).** D:1084–1087 and T:1307–1309 do not await listeners. A return sent before the terminal event can still race persistence or C:396–417 restoring the same failed hand-off. T:1866–1907 does not sync draft text or attachments. W/App.tsx:1059–1081 ignores ordinary persist updates. T must handle `messagesReturned` and M's helper must merge by ID before the first await, remove those rows, preserve newer input, issue a draft sync for the selected thread and persist text and attachments for either thread. Give a rejected entry one restoration path. Test returning two entries with pictures while typing, switching and reopening.

**F1-04 · Distinguish refusal from acceptance and preserve Continue (row 17, criterion 4).** Ordinary rows receive a local ID (E/app-store-timeline.ts:32–44) but C:657–660 passes none. New sends in the background with rollback disabled (E/app-store-worktree.ts:144–151). A negative acknowledgement arrives later as `runFailed` (D:273–286). Carry the same row ID through both sends and return a definite refusal to that thread's box. C:480–484 resends a missing-login refusal assuming its row still exists. Reconcile that specific returned item on successful Continue, preserving unrelated text and pictures and displaying one row. Keep the existing login test at T:2527–2537. The resend must use the refused payload alone (continue_after_failure_criteria.md:31–34). Never restore or resend solely because command discovery failed after acceptance. Test first prompt, later refusal, failed switch, successful Continue and accepted send with failed refresh.

**F1-05 · Define one real end of a turn (rows 18, 26, 34, 41).** Mapping settlement already emits `runCompleted` (event-mapper.ts:102–104). T:1655–1661 clears the failure offer on completion, T:1704–1709 refreshes usage and commands, and E/notification-manager.ts:119–130 announces completion by run ID. A synthetic completion during restart or retry can clear a valid offer and announce a false finish. P should settle a handled command once only if its own turn never started. Keep reservation, returned input and dialog closure out of terminal events. Check one notification per real completed reply, no false failure offer, and the existing stats/file agreement after retry, compaction and the next answer (D:654–668).

### Handoffs

**F1-06 · Keep the question through navigation (row 28, decision D).** E/app-store-workspace.ts:99,118 and T:471 explicitly cancel on leaving. T:579,889 clears UI before reload. The P/S split of repair 32 misses those store paths. Assign T to remove navigation cancellation, skip busy or asking threads before clearing, and consume `hostUiRequestClosed` for just the matching session and request. T:1359 currently drops the request before writing. Publish the successful removal and handle write failure explicitly. P must retire its timeout on answer or child change and allow questions before agent_start from a replacement (D:796–804,918). Preserve the typed answer across remount in W/App.tsx:2694 and extension-session-ui.tsx:92–104. Test leave, Refresh, return, answer, then timeout and child loss.

**F1-07 · Close an archived child at the right time (rows 22–23, decision C).** D:604–611 does nothing before open finishes. T:1215–1218 then subscribes. D:1068 publishes idle before failure or cancellation, and T:1629–1660 tears down subscriptions and offers on close. Closing on the first idle snapshot can swallow the final event. T should recheck the current archive mark after opening and after terminal processing, dialog dismissal and queue drain. Close only a still-archived, fully idle child. Avoid installing a stale subscription. Test archive during open, archive while waiting, unarchive before completion and a fresh reopen with one functioning child.

**F1-08 · Pass the target all the way through (rows 10, 13, 14, 16, 40).** An optional argument can silently disappear at W/tauri-bridge.ts:114,197–218, E/main.ts:1074–1113 or T:380–416. C:46–54,72–77 writes the visible state unconditionally. Assign M the callers including use-slash-menu.tsx:285, IPC types, preload and composer, S the Tauri bridge and main handlers, T the store forwarding. Only update the visible box for its owner. Test delayed A submit, edit, attachment and Stop while B is selected through both bridges.

**F1-09 · Agree on the attachment result (rows 9, 16, 35).** The Rust picker and drop return one Result for the whole batch (src-tauri/src/lib.rs:319–331). W/tauri-main.tsx:10–21 awaits conversion before dispatch, W/tauri-native-attachments.ts:23–37 loses rejection details and W/tauri-bridge.ts:197–201 expects an array. M alone cannot implement 33. S and M should capture the destination before the read, return accepted files and named errors together, and release Send on success, failure or cancel. P should add translated paths only at the RPC write, including D:272,298,316, so a returned, drained or retried document gets one path and the original text stays intact. Test a valid document and image plus a rejected item in New and an existing thread, including WSL.

**F1-10 · Match the approved list (rows 32, 45, 47).** Repair 57 offers an explanation where the page promises the names pi supplies. E/external-pi-runtime-supervisor.ts:289–290 supplies an empty array. S and T can show the reported extension commands and sources already available beside skill discovery (T:1776–1794), without scanning for unreported extensions. Repair 51 retains a 30-second cache (E/app-store-files.ts:3–11). M should refresh once per menu opening and test an immediate rename. Drop the A-45 startup transcript edit from 50. The page explicitly leaves it out.

**F1-11 · Keep genuine stops visible (row 36).** E/app-store-timeline.ts:247–253,310–320 removes Working before writing Stopped. A real interrupted run need not have a pending marker in saved history. Filtering on that marker alone hides real stops. P should distinguish idle duplicates from interruptions using the surrounding completed or unfinished turn, keeping ambiguous rows and “Stopped by you”. T and P should filter the display copy only, keeping the saved records intact. Test idle repeats, a partial answer and an interrupted tool across two reopens.

**F1-12 · Name one lead per shared repair (plan lines 30–33).** All 60 numbers appear. Eight have two builders and no named integration owner. Use one lead for the cross-file test, for example T for 05, 11, 42 and 50, P for 12 and 32, S for 34 and 43. Also assign M the composer portions of 08 and 10, P the timeline part of 10 and T the event handlers above. Resolve the overlapping `tauri-*.ts*` and `tauri-native-attachments.ts` ownership in M's favor for that file. Record these handoffs before concurrent edits and supersede the old pass conditions for 17, 30, 33 and 57. In particular, a navigation test must assert zero cancellations.

### Laptop

**F1-13 · Check the old file before changing its folder (row 1, criteria 3 and 5).** “Thread files there first” has the right order but lacks a stop condition. The existing probe (all_faults_search/shell-check.md:31–53) reopened the same ID with zero messages after only the launch path changed. D:863–866 picks the first matching filename. S and the chief should close the app and wait for its children to exit, match catalog ID to one file and the intended WSL physical directory, and keep copies. Obtain pi's before count from the original file in its recorded directory. Change only a confirmed wrong first-line cwd, compare remaining bytes, and verify the same file, ID, physical cwd and equal pi message count using the corrected launch on copies before first live open. Keep the app closed between header correction and the new launcher. Leave correct files untouched. Stop on ambiguous matches or unequal counts. Keep the old build and matching originals together for rollback before new work. Verify again with the installed build.

Verdict: REVISE

## Plan Response Round 1

Builder: Claude Opus 5.6. All thirteen accepted and written into the plan: F1-01 border 1; F1-02, F1-03, F1-04 border 2; F1-05 border 6; F1-06 border 3; F1-07 border 7; F1-08 border 4; F1-09 border 8; F1-10 border 10 and the table (50); F1-11 border 9; F1-12 the leads under "Who builds what"; F1-13 the section on the laptop's thread files.

## Plan Audit Round 2

All 13 findings are closed in the revised plan. No blocking findings remain.

- F1-01 through F1-05. Borders 1, 2, 5 and 6 distinguish a reserved start from compaction, give each message one return path, preserve Continue and limit completion notices to real replies.
- F1-06 through F1-09. Borders 3, 4, 7 and 8 preserve questions on navigation, carry the originating thread through both bridges, defer archive closure until work ends and add document paths once at dispatch.
- F1-10 through F1-12. The repair 50 exception and borders 9 and 10 match the approved list. All 60 repairs are assigned. Each of the eight shared entries in the table has one lead for the joint test.
- F1-13. The laptop procedure verifies copies with pi before changing live files, stops on mismatches and keeps the old app and files together.

Implementation and test results remain for code review.

Verdict: PASS

## Decision-model check 1 (plan)

State: `all_faults_check_1.json`. Model `liquid/d1-ultra-20261015`, call `gen-dec-1798469965-eJkOYQ0rKdI4WP5P13tj`, cost $0.00031.
Criteria not met 0.51, scope breached 0.34, scope missing 0.60. FLAG.

## Decision-model check 1 (plan)

State: `all_faults_check_1.json`. Model `liquid/d1-ultra-20261015`, call `gen-dec-1798469965-eJkOYQ0rKdI4WP5P13tj`, cost $0.00031.
Criteria not met 0.51, scope breached 0.34, scope missing 0.60. Flag: the plan didn't show that each of the 51 rows has a repair and a builder. Checked by script: all have; the table is now at the end of the plan.

## Decision-model check 2 (plan)

State: `all_faults_check_2.json` (with that table). Same model, call `gen-dec-1798469985-6yrwaSqt721iGSSXiRjc`, cost $0.00027.
Criteria not met 0.14, scope breached 0.13, scope missing 0.37. No flag.

## Implementation Audit Round 1, part 1 (driver)

1. **G1-01 (08, 13, 29, 32) A waiting question can go to the wrong provider.** In `pi-rpc-driver.ts:316,344–354,888–902,929–933`, the first command adds transcript text before pi accepts it. A handled command can finish without a session file (pi 1.9.0 `core/agent-session.js:1728–1734`, `core/session-manager.js:815–839`). Replacing pi to release the queue then skips restoring the chosen model and level. In `model-case.mjs`, the question went to `default/other low` without a model change. Reload before the command kept `picked/model high`. Reload after the command and a refused first send also lost the choice. Use the absence of a session file to restore the choice even when local text exists. Verify it before writing the question or leave it unsent.

2. **G1-02 (12, 13, 29, border 2) A refusal or an extension's completed input can be sent again.** `rpc-client.ts:153–177` processes a whole read before promise callbacks run. In `same-chunk.mjs`, a refusal and `agent_settled` in that read caused a fresh `prompt second` and no return. Separate reads returned it once. Even in separate reads, `delivery-cases.mjs` replayed both a handled steer and a handled follow-up. Pi can report `handled` without queueing (`core/agent-session.js:1876–1891`, `modes/rpc/rpc-mode.js:342–348`). `pi-rpc-driver.ts:366–391,438–450,1041–1066` promotes entries before resolving their disposition and ignores successful handling. Resolve each pending handoff before promotion, remove handled entries, return refusals once by id and replay only confirmed parked work.

3. **G1-03 (12, 13, border 2) Stop can return the consumed message and lose the waiting picture.** `pi-rpc-driver.ts:366–379,1120–1135` marks entries at write time and assigns each count decrease to the first written entry of that mode. Pi dispatches concurrently and awaits input hooks (`modes/rpc/rpc-mode.js:663–665`, `core/agent-session.js:1876–1891`). In `reload-and-order.mjs`, the second entry entered and left pi's queue before the delayed first entry arrived. The driver announced the first as started and returned the second on Stop. Track ids in actual insertion order per mode, or serialize same-mode handoffs through acknowledgement.

4. **G1-04 (12, border 2) Failed manual compaction sends the held question.** Pi emits `aborted: false` with an error before rejecting (`core/agent-session.js:2467–2487`). In `pi-rpc-driver.ts:1090–1116`, only cancellation gives the queue back, then every outcome calls `startNextWaiting`. In `delivery-cases.mjs`, failure wrote `prompt next` and returned nothing, just like success. Cancellation returned the entry. Give back the text and pictures on failed manual compaction with no active run, as on cancellation. Drain only on success.

5. **G1-05 (08, 12, P's 20:31 contract) Stop loses an explicitly refused prompt and can end the next run.** In `stop-refusal.mjs`, pi refused the initial text and picture either side of the abort reply. Both orders gave one cancellation but neither `messagesReturned` nor `runFailed.refusedMessage`. With a new turn between refusal and abort reply, one Stop gave two cancellations and left the new turn idle. `pi-rpc-driver.ts:358–362,467–481,1169–1198` drops the refusal during cancellation and lets an old abort end the current run. Return the explicitly refused input once by id, keep one cancellation and check the original run and client before acting on an abort result.

6. **G1-06 (32) Reload waits behind a busy thread and reports success.** `pi-rpc-driver.ts:539–579,587–598,795–803` checks for work or questions inside the operation queued behind manual compaction, which has no deadline. In `reload-and-order.mjs`, reload stayed pending throughout compaction, then replaced pi and returned true. The caller cannot report deferral as agreed at 20:44. When already busy or asking, mark the change for the next message and return false before queueing. Keep the check inside the operation too.

7. **G1-07 (01) The folder tool can approve an ambiguous correction.** `scripts/fix-thread-folders.py:84–95,106–122,243–250` indexes filename suffixes and removes each match on first use. Pi looks up ids from the headers of JSONL files (`core/session-manager.js:1467–1482`). In `lookup.py`, two conventional filenames stopped correctly. A second header with the same id in `2026-12-28_abc copy.jsonl` was unmatched and the first file marked `to correct`. Two catalog folders for one id yielded `to correct` and `no file yet`. Check header ids across the files and distinct catalog folders per id before approving any change. Stop on either ambiguity.

Checked the builders' existing build with 105 passing driver tests, including Stop during replacement, attachment paths, dialog writes and expiry, retry output, missing folders, metadata times and simulated WSL launch. The separate probes in `/private/tmp/alpi-astra/g1/` used fake clients and synthetic files only.

Part verdict: REVISE

## Implementation Audit Round 1, part 2 (message box)

1. **G2-01 (09, 15, border 1) A model change can overtake Enter and send the prompt to another provider.** In `ready.mjs` I selected an archived thread, pressed Enter on `p1/m1` and delayed unarchiving. The thread still said idle. Picking `p2/m2` succeeded and that provider received the earlier prompt. In `archived-order.mjs` the second Enter reached pi first. `app-store-composer.ts:315–332,621–630` checks for a pick once, then awaits readiness and unarchive without reserving the thread. Reserve it before either wait, hold later sends in order and exclude model changes until the driver takes over or the start unwinds.

2. **G2-02 (04, 12, 50, borders 2 and 4) A's refused words can be saved in B.** `desktop-state.ts:177` and `app-store-composer.ts:703–705` publish a global last-three list without a thread key. In `returns.mjs` the App effect saw B, then B again after the store selected A, returned A's message and selected B between renders. `App.tsx:1125–1164,1504–1508` prepended A's words to B and marked them for saving. Both drafts then contained A's text. With four simultaneous refusals in one thread, `continue.mjs` showed four messages in the store but the next render saved only three. Associate returns with the thread and reconcile all unseen returns for that thread before saving, without a fixed three-entry cutoff.

3. **G2-03 (04, 05, 10, 12, 16) The next edit can erase returned text and the next send can take its picture.** The window sends a whole draft or a text string with no indication of the returns or attachments it saw (`App.tsx:692–705,1504–1508`, `ipc.ts:401–406`). The store overwrites the draft and takes all current pictures (`app-store-composer.ts:38–56,270–274,291–310`). In `returns.mjs` an edit arriving after the refusal, followed by a switch, left only the newer words on disk, the old picture in the box and no refused row. In `ownership.mjs` the next Enter already in flight sent `first.png` with “later” before the return was displayed. Pass the return position seen by the editor and the submitted attachment ids. Preserve unseen returns and consume only the submitted pictures.

4. **G2-04 (04, 10, border 2) Continue can restore the sent prompt on disk and erase newer words on screen.** In `continue.mjs` I typed “newer” during the model switch and delayed its draft write until the retry was accepted. The command sync replaced the box with empty text, while the saved draft contained both the already-sent “refused” and “newer”. Even with the edit already saved, `further.mjs` lost the indentation of the next line. `app-store-composer.ts:633–646` and `App.tsx:1143–1164` replace the draft from an earlier snapshot. Remove just the retried message and its separator from the current draft on both sides, preserving later edits and their whitespace.

5. **G2-05 (09, border 4) The Tauri argument list can refuse a fast follow-up.** While the window still shows idle, `App.tsx:704` passes `undefined` for options. The argument array in `tauri-bridge.ts:58–60,224` becomes `[text, null, target]` over JSON. If the store now sees running, `app-store-composer.ts:331–332` reads `null.deliverAs`. In `serialized.mjs` this returned the text with a TypeError. Direct JavaScript and an explicit empty object both queued it. Pass an empty options object or read `options?.deliverAs`.

6. **G2-06 (07, 16) A picture-only New draft can lose the chosen account, model and level.** In `read-files.mjs`, changing folders during the image read cleared all three picks. The picture then arrived with the picks unset, allowing the folder defaults (`App.tsx:575–577`). Changing folders just after the read preserved all three. `App.tsx:1242–1267,1696–1707,1884–1894` counts only completed pictures and text. Treat a pending New read as part of that draft when deciding whether to reset the picks.

7. **G2-07 (04) A refused command loses its instructions if typing has resumed.** In `enter.mjs` a delayed refusal of `/compact keep all code` left only “later” and no return. `app-store-composer.ts:294–306` skips restoration whenever any draft exists. `message-box.test.mjs:91–99` even expects the earlier command to disappear. Preserve both texts in their own thread on refusal. Also guard the pending immediate command per thread. Two submissions reached the compact handler before its first reply (`App.tsx:692–709,1050`, `use-slash-menu.tsx:291–295`).

8. **G2-08 (42) An old success clears a newer failure.** In `further.mjs` I delayed `/name`, then had a message refused. The reason appeared, disappeared when the rename finished and stayed gone after switching away and back. `app-store-composer.ts:833–868` clears the thread's error unconditionally. Clear only the error that the completed action settled.

9. **G2-09 (09) A refused extension command still splits a streaming answer.** `app-store-composer.ts:331–363,606–617` routes a busy extension through the plain prompt path, which clears the active assistant before acceptance. In `split.mjs` the control finished with one “one two” row. With a refused `/ext` between deltas, the finished thread had separate “one ” and “two” rows. Leave the active reply intact when declining a busy extension. The joined-text assertion in `message-box.test.mjs:61` cannot detect that split.

10. **G2-10 (27) Enter on a local command in New can select an unrelated skill.** With `/skill:status-report` available, `menus.mjs` showed that typing `/status` and pressing Enter replaced it with that skill. The second Enter passed it to the first-prompt path. With no similar match, `/compact` correctly gave the local explanation. `App.tsx:2174,2338` runs the slash menu before validation. Bypass fuzzy selection for a typed session-only command in New unless the runtime actually defines that name.

11. **G2-11 (26, 27) Picking a model from the slash list can leave an unusable command.** In `menus.mjs`, choosing Model via `/mod` and then choosing the model produced `/model m1` with no provider and no pick. Exact `/model` called the picker with `p1,m1`. `use-slash-menu.tsx:248–258,312–323` empties the query when opening the option list, then treats the absent query as an inline completion. Preserve the primary command context through the option pick.

12. **G2-12 (51) Reopening @ still allows a deleted file to be inserted.** `use-mention-menu.tsx:44–46,61–85,132–138` clears the previous list only on a folder change. In `menus.mjs`, after closing and reopening in the same folder, Enter inserted `@deleted.md` while the new lookup was pending. Clear the previous choices on close and allow selection only from the current opening's reply.

13. **G2-13 (33) An overlapping successful read can hide a file refusal.** `App.tsx:1871–1881` replaces a thread's entire refusal line on each completion, even with an empty string. In `read-files.mjs` the rejected `too-big.png` and a valid picture finished together. The picture was added and the final error was empty. Keep the named refusals from overlapping reads together until the batch is shown.

14. **G2-14 (09, 12) Two delivery tests fail on unrelated timeline labels.** Both full runs and the focused run failed at `delivery-store.test.mjs:47,79`. The first assumes exactly two previous rows, so the preceding “Worked for 1s” or “Worked for 3s” fails it. The second rejects “Stopped by you” even though border 9 preserves that label. Compare the rows added by the tested send and check that the unsent messages and pending Working row are gone. Keep the no-prompt, draft and picture assertions.

Checked 18 passing tests across the three unit files, including thread-specific draft updates, normal refusal and retry, Stop and restart with pictures, mixed attachments, and fresh accented Git names. The updated New start check also passed the unrelated-error case. Probes in `/private/tmp/alpi-astra/g2/` used fake pi, temporary data and simulated window timing.

Part verdict: REVISE

## Implementation Audit Round 1, part 3 (display and shell)

1. **G3-01 (23) Two simultaneous Windows launches can still start two writers.** `src-tauri/src/lib.rs:1221–1241` registers the plugin first, then starts a backend in every process that reaches setup. In `tauri-plugin-single-instance-2.4.5/src/platform_impl/windows.rs:70–77,102–120`, A creates the mutex at line 71 and its hidden window at 116. If B runs between those steps, it sees the existing mutex but finds no window. It skips the only exit and returns success. Both can then save the same thread files. Require exclusive ownership before starting the Windows backend, even when the first window is still being created. Keep the existing focus route. This is a source finding.

2. **G3-02 (39) Stage can add other files to the index.** In a temporary Git subfolder, `git.mjs` selected `[id].ts`. Its preview included `d.ts` and `i.ts`, and staging it added all three modifications to the index. The space-containing name worked alone. In `app-store-diff.ts:54,61,93`, Git still interprets patterns after `--`. Use Git’s `--literal-pathspecs` for both regular and cached diffs and for add.

3. **G3-03 (39, 40) A row from one workspace can stage a file in another.** `App.tsx:2821–2829` keeps the same panel mounted. In `panel.mjs`, A’s `file.txt` remained clickable while B loaded, and Stage sent `("B", "file.txt")`. After B showed `b.txt`, A’s earlier Stage finished and replaced B’s list with A’s again. The old callback starts a fresh request using the shared counter in `diff-panel.tsx:40–81,92–100,128–133,180–215`. Scope the panel and its file request to the current workspace and session so old rows and Stage callbacks cannot act on the next one.

4. **G3-04 (11, 20, 28) Open Folder during launch can leave the window on the startup error.** The menu is live before backend startup in `src-tauri/src/lib.rs:1098–1108,1235–1241`. Before the pipe exists, the send error is ignored. With the pipe open and handler registration delayed as during `main.ts:821`, `early.mjs` got a fatal “No backend handler registered for alamelu-pi:add-workspace-path” followed by ready with 68 handlers. The same pick after ready worked. The rejection escapes `tauri-backend-transport.ts:128–138,151–155,179–181` and fails the waiting initial state request (`lib.rs:54–73,1012–1018`, `tauri-bridge.ts:255–257`). The startup error view never retries (`tauri-main.tsx:38–42,309–311`). Enable the menu once ready and handle a rejected pick locally.

5. **G3-05 (25) An invalid shell can still kill the running terminal.** In `restart.mjs` the missing path was rejected and the original shell retained its variable. A directory passed the Mac execute check, the old shell was disposed and the replacement exited with code 1. On Windows the check returns immediately, even for a missing executable. In `terminal-service.ts:139–152,386–398,430–435`, resolve the configured command to an executable file before disposing the old PTY. Preserve Windows command lookup for bare names.

6. **G3-06 (20) The folder picked can change while opening New.** In `pick-new.mjs` the bridge opened B, then the view change returned with A selected. The bridge announced A as the picked folder. An ordinary success announced B and a refusal announced nothing. Both `tauri-bridge.ts:93–101` and `tauri-backend-transport.ts:214–225` replace the add result and publish the later selection. New takes that ID at `App.tsx:1351–1354`. Keep the ID from the successful add and suppress a superseded pick if the selection changes during the wait.

7. **G3-07 (40) An absolute tool path can select a different file.** In `panel.mjs`, with workspace `/dev/project` and both files listed, opening `/dev/project/lib/project/a.ts` selected the root `a.ts`. Even `/other/project/a.ts` selected it. `diff-panel.tsx:28–30,65–68` takes the first suffix matching just the last directory name. Strip the full workspace prefix in the tool’s path format, including WSL, and compare the entire relative name.

8. **G3-08 (40) An earlier tool request overrides a later click.** In `panel.mjs` I requested a from the timeline, clicked b while the list was loading, then returned the list. The selection went back to a with b’s text still present in that render. In `diff-panel.tsx:61–68,96–117,204` only a list response clears `wantedFile`. Clear it on an explicit row choice and show diff text only for the selected file.

9. **G3-09 (41) A normal Git diff gains a numbered blank line.** In `git.mjs` Git returned `@@ -1 +1 @@` for a one-line file. The parser returned added line 1 and a nonexistent context line 2. `diff-inline.tsx:72–75,95–98` counts the empty fragment after the final newline. Skip that fragment and keep actual blank context lines, which start with a space.

Checked all 20 tests in the four named unit files and 11 Mac Rust library tests in an isolated copy. Retry rows, interrupted tools, intact web links, theme persistence and slow startup passed. Checked close and Windows paths against Tauri 2.11.5, wry 0.55.1, single-instance 2.4.5 and winrt-notification 0.7.3 source only. Probes in `/private/tmp/alpi-astra/g3/` used temporary Git and PTY data, simulated panel hooks and a stand-in backend.

Part verdict: REVISE

## Implementation Audit Round 1, part 4 (store and pages)

1. **G4-01 (05, 19, 21) Restart can replace A’s unsent text with B’s.** In `races.mjs` I started with two drafts saved by `9201146`, then copied the files after Remove saved B’s removal but before the UI save. Reopening selected Alpha, showed “B still here” and saved that text under **both** IDs. Alpha’s “private A” was gone. Letting Remove finish kept both drafts. `app-store.ts:956–963,1133,2587–2601` applies the old selection’s top-level draft to whichever thread survives. Restore by key. Use the legacy single draft only for its original thread when no keyed draft exists.

2. **G4-02 (19) Removing a folder can leave pi working in it unseen.** In `pending.mjs` I held the new pi’s first state response in A, then removed A. Remove succeeded. After release, pi received “task in A” with only B listed. The thread was absent, its saved rows were empty after the answer and its pi was still open. `app-store.ts:1247–1255` checks only listed sessions. `app-store-worktree.ts:104–118,131–149` creates and sends across that gap. Count pending starts as work in that folder until the thread is accounted for. Keep the check in force until removal finishes (`app-store-workspace.ts:63–66`).

3. **G4-03 (21, 05) One failed UI read wipes all drafts and preferences.** In `data.mjs` a read error on a valid version 9 file from `9201146` lost both drafts, the selected thread and the terminal shell without a warning. Removing only the final brace had the same result. `app-store-persistence.ts:39–43,85–87` returns an empty object in both cases. `app-store.ts:890–892,1115,1147,2126–2152` then saves defaults. Treat only a missing file as a new install. Put the read inside the guarded startup and keep writes off until the real file has loaded.

4. **G4-04 (02, 50) A late opening read erases a newer exchange.** In `races.mjs` the selected thread’s startup load and `getSelectedTranscript` both read the old history. I released the first, sent a question, received its answer, then released the second. Both new rows disappeared from the store and were still missing after restart. `app-store.ts:224–231,969,1305,1332–1349` checks the loaded flag only before the wait. Share the in-flight transcript load by thread so neither reader can replace live rows.

5. **G4-05 (02, 05) An older transcript save can finish after the quit save.** In `cache.mjs` I held the first exchange’s file write. Shutdown returned with two exchanges on disk. Releasing the first write left only one. `app-store.ts:239–256,2193–2199,2264–2271` drops a timer from the list before its write finishes, and `json-file-store.ts:20–23` writes directly to the same path. Order writes per thread and have shutdown await the last one, including any already started.

6. **G4-06 (02, 21) An unreadable transcript is treated as absent and overwritten.** In `cache.mjs` I made a valid cache read fail with `EIO`. With no replacement rows from the stand-in pi, the saved exchange became an empty array and the thread showed no error. `json-file-store.ts:11–17` and `app-store.ts:1338–1348,2211–2230` take the same path for missing, unreadable and unrecognized records. Only rebuild automatically for a missing file or a recognized migration. Preserve a failed read and report it on its thread.

7. **G4-07 (19, 22) A refused removal is committed by the next unrelated save.** In `data.mjs` a rejected catalog rename left A and B on disk as expected, but the shared list already omitted A. Renaming B then removed A on disk too. `json-catalog-store.ts:267–290` mutates the shared object before the write queue runs. Apply each change inside the queue to a copy of the last committed state and publish it only after successful replacement.

8. **G4-08 (21, 22) A damaged catalog can silently lose its folder list.** In `data.mjs` I kept version 2 and the folder records but changed the array to an object. Startup reported no error. Adding one folder left only that folder on disk. `json-catalog-store.ts:308–320` substitutes empty lists for malformed fields. Reject malformed existing lists before any sync writes them back, retaining the supported older format.

9. **G4-09 (05, 21, 43) A failed settings save can delete the entire UI file.** In `data.mjs` I injected `EPERM` on replacement while changing the shell. The file containing both drafts and the preferences vanished. A later successful shutdown recreated it. `app-store-persistence.ts:107–129` unlinks the good file and retries the failed rename. Keep the previous file on replacement failure as the catalog now does.

10. **G4-10 (43) A failed shell save is silent and still changes the setting.** The same rejection in `data.mjs` left the new shell in memory, no error line and the refused value saved by a later quit. `app-store.ts:512–540` installs the new value and clears the error before saving. `App.tsx:108–116,2091–2097` handles only fulfillment. Retain the last saved value on failure and show the reason in the originating section without depending on another successful write.

11. **G4-11 (24) Leaving Models can lose a tick or apply a repository list globally.** Two quick ticks survived while the page stayed open. In `ticks.mjs`, returning to Models and ticking again while the first save waited lost the later tick. Switching to App global before a queued second tick ran wrote the repository’s list globally. The queue belongs to a component that unmounts (`settings-view.tsx:130–138`, `settings-models-section.tsx:33–45,64–76`), and `app-store.ts:773–790` uses the scope at execution. Keep the pending list and queue across navigation, tied to the scope and repository of the edit.

12. **G4-12 (24, 53) A model tick can undo a saved thinking level.** In `ticks.mjs` I delayed a repository tick after its read, saved High, then released the tick. The file went back to Low. `app-store.ts:643–664,785–790,2861–2870` reads and rewrites the whole settings record independently for each control. Serialize the read, edit and save together for the same project file.

13. **G4-13 (24, 43) Ticking a model can overwrite damaged repository settings.** In `ticks.mjs` a settings file missing its last brace contained a default level and another key. Ticking a model replaced everything with just `enabledModels`, without an error. `app-store.ts:2851–2870` treats every failed read as empty. Only start an empty record for a missing file. Refuse the edit and explain the read failure otherwise.

14. **G4-14 (P-25, border 7) A refused model change keeps an archived pi alive.** In `model.mjs` I archived First while its model change waited. After refusal the thread was at rest and Second was selected, but First still had its pi and subscription until an unrelated refresh. The successful control closed both. `app-store.ts:591–598,1212–1244,1824` skips a change in progress and misses its end when no later event follows. Recheck the archive mark and rest state when the model operation settles, including refusal.

15. **G4-15 (53) New sends a level the chosen model cannot use.** With High as the default and an Off-only model, `model.mjs` recorded `initialThinkingLevel: "high"` and a `set_thinking_level` request for High. `model-selector.tsx:171–180` filters the choices but `App.tsx:576–578,1089–1093,2195–2205,2660` retains the earlier level and `app-store-worktree.ts:104–115` forwards it. Resolve the shown and submitted level together against the chosen model’s known levels, including the per-repo fallback.

16. **G4-16 (10, 36, 57, border 10) A successful empty command list leaves dead entries on both pages.** In `previews.mjs` after a reply pi returned zero commands. The store showed one skill and one extension, yet both folder lookups returned undefined. `app-store.ts:1889–1928,2004–2024` uses the previous display list as the fallback when discovery finds none. Rebuild from the underlying runtime inventory and current command lists. Keep the previous list only on discovery failure.

17. **G4-17 (49) Search still misses saved answers after restart.** In `migrate.mjs`, a thread written by `9201146` contained “saffron” on disk, but only its title was searchable until opened. In `previews.mjs`, “marigold” at the end of a 1,021-character preview matched before quit and vanished from the 1,000-character saved preview. `app-store.ts:113–114,1347–1356`, `app-store-utils.ts:220–221` and `sidebar.tsx:856–866` give search different input after restart. Use the same latest preview and fill missing previews from existing saved rows without opening pi.

18. **G4-18 (25, 38) A paste during terminal replay disappears.** In `replay.mjs` the panel passed a typed key and suppressed the recorded query response. The same 150,000-character paste delivered zero characters during replay and all 150,000 afterward. xterm’s `src/browser/Clipboard.ts:51–55` emits data without a key event. `terminal-panel.tsx:252–273` drops that data while relying on keys alone. Preserve actual paste input during replay while suppressing responses from the replay itself.

19. **G4-19 (25) A failed long paste sends the tail alone.** In `replay.mjs` I rejected the first write. The remaining 18,929 characters were still sent and no error surfaced. `terminal-panel.tsx:247–250` swallows each failure before sending the next piece. Stop that paste at the failed piece, report it in the panel and keep the next independent input usable.

All five adapted window tests follow the list. `reopen-state.spec.ts` (row 4) checks idle before retaining the streaming checks. `sidebar-ordering.spec.ts` (43) checks unchanged time and position after rename, then promotion on an answer. `workspace-menu.spec.ts` (21) checks Cancel, Escape and confirmed removal in the app dialog. `composer-controls.spec.ts` (44, repair 53) asserts the exact supported list and still selects High and inserts Medium. `model-presets.spec.ts` (44, repair 53) replaces an impossible High click with the Off-only list and still checks pi’s actual level. That existing-thread check does not exercise G4-15.

Checked 23 passing tests across `thread-store`, `settings-pages` and `thinking-levels`, including ordinary removal and reattachment, preserved questions, interrupted runs, last-click selection and platform labels. Probes in `/private/tmp/alpi-astra/g4/` used scratch data, the source snapshot from the unit run, a stand-in pi and simulated UI callbacks. The five adapted specs and both new window specs were read only.

Part verdict: REVISE

## Implementation Response Round 1

All 49 findings of the four parts are accepted; each belongs to a row of the list. By builder:

| Findings | Builder | Repair |
| --- | --- | --- |
| G1-01 to G1-06, G2-14, G3-02, 03, 07, 08, 09, G4-04, 05, 06, 17 | P | driver, changes panel, transcripts |
| G2-01 to G2-13, G4-15 | M | message box, New page |
| G1-07, G2-05 (at its source, in the transport), G3-01, 04, 05, 06, G4-10 to 13, 18, 19 | S | shell, settings, terminal, folder tool |
| G4-01, 02, 03, 07, 08, 09, 14, 16 | T | store, catalog, window state |

Added by us: on Windows a start right after closing waits for the closing app and then opens (before our change it opened; with the plugin alone it would have opened nothing).

## Implementation Audit Round 2, part A

Three of the 30 still need repair. The probes and their output are in `/private/tmp/alpi-astra/r2a/`.

1. **R2A-01 · G2-07 (04, row 14) A refusal from pi still loses the instructions to /compact.** This needs just one attempt on a short thread. In `compact.mjs` I sent `/compact keep all code`, typed “new words” and had pi report “Nothing to compact” as in `compaction-queue.test.mjs:323–335`. Only “new words” remained in the box and on disk. The same happened on a negative RPC reply before compaction started. The passing test at `message-box.test.mjs:95–102` makes the driver throw. The actual driver resolves at dispatch (`pi-rpc-driver.ts:599–615,1143–1165`), so the catch in `app-store-composer.ts:295–306,839–842` never gets pi's refusal. Keep the original command with that manual operation and put it back once, before newer words in its own thread, on an explicit refusal. The successful control left only the newer words, as it should. Retyping /compact twice is outside this finding.

2. **R2A-02 · G1-02 (13, 32, row 18) Another Enter can interrupt a follow-up at the end of a reply.** Rare, with a slow extension input hook. In `late.mjs` the real RPC client had written “two” with a picture when “one” settled. Left alone, “two” became the next prompt. Pressing Enter on “three” while pi still owed the answer closed the first client, sent “three” next and returned “two” with “RPC client closed”. `late-store.mjs` confirmed the same order and the picture back in the box. Reload alone also closed the client and reported success. `pi-rpc-driver.ts:467` waits for the answer, but lines 1098–1101 publish idle, and 252–265, 620–630 and 920 allow another start or replacement. Keep the thread busy for sends and replacement while that answer is outstanding. Hold later messages behind it until its disposition is known.

3. **R2A-03 · G2-01 (08, 09, row 7, border 1) A pasted path can lose its place in line.** Rare, while reopening an archived thread. In `path-simple.mjs` I delayed just the first unarchive. The thread showed idle with no opening in progress. After “first”, I sent “/tmp/review.ts please check this” and then “third”. Both the transcript and pi put “third” before the path. Ordinary text kept its place. `app-store-composer.ts:295–309,324` waits behind the first send for any leading slash, then discovers this is ordinary text and takes its turn after “third”. Check whether this is a local command before that wait. Let ordinary paths reserve their place with the other messages.

The other 27 are repaired on the evidence below.

| Finding | Check |
| --- | --- |
| G1-01 | `model-case.mjs` kept the picked provider, model and high level after an extension, a reload and a refusal. The delivery test blocked a level pi did not restore. |
| G1-03 | The delivery test held the first acknowledgement. The second follow-up waited and Stop returned only the second, with its picture. |
| G1-04 | `delivery-cases.mjs` returned the waiting question on failure and cancellation. Only success sent it. |
| G1-05 | `stop-refusal.mjs` returned the refused message once on either side of the abort reply and left the next run running. |
| G1-06 | `reload-and-order.mjs` got false during manual compaction with one child. The separate wait for a follow-up is covered by R2A-02. |
| G1-07 | `lookup.py` rejected duplicate headers, duplicate filenames for the id and conflicting folders. The unique case passed. |
| G2-02 | `returns.mjs` skipped the intermediate renders. A's words stayed in A and all four returns survived in B. |
| G2-03 | The late edit in `returns.mjs` kept both texts on disk. The message-box test sent the later words without the unseen picture. |
| G2-04 | `continue.mjs` sent the refused text once and kept “newer” on screen and disk. The unit test kept the indentation. |
| G2-05 | Transport test 4 restored the omitted middle argument and kept the target. The box now passes options. |
| G2-06 | `read-files.mjs` kept provider, model and level on changing folders during and after the image read. |
| G2-08 | The message-box test kept the newer error through both a delayed rename and a model change. |
| G2-09 | `split.mjs` kept “one two” together through the refusal of /ext and returned /ext to the box. |
| G2-10 | `menus.mjs` left /status for New's thread-only warning even with the similarly named skill. |
| G2-11 | In the same probe /mod and /model both picked p1/m1. |
| G2-12 | Reopening @ in that probe showed no stale file. Enter left @ alone. |
| G2-13 | `read-files.mjs` retained the refusal of too-big.png alongside the accepted image. |
| G2-14 | All eight delivery-store tests passed, including Stop and restart. |
| G3-01 | `win.py` checked the source against the locked Windows bindings, plugin window names and Tauri's Ready event. Only the mutex owner reaches setup. A start during shutdown waits up to 25 seconds. The new Windows-only test and actual launches still need Windows. |
| G3-02 | `git.mjs` previewed and staged only [id].ts beside d.ts and i.ts. |
| G3-03 | `panel.mjs` with the thread key in App showed no A rows while B loaded. A's late Stage response left B alone. Also covered by faults-pi test 4. |
| G3-04 | Open Folder starts disabled until ready. Transport test 2 kept startup alive through an early pick. |
| G3-05 | Terminal tests 2–3 kept the live shell variable after missing paths and directories and exercised Windows lookup with stand-in programs. |
| G3-06 | Bridge test 2 and transport test 5 suppressed the pick after a switch and announced the right folder on success. |
| G3-07 | `panel.mjs` selected the nested file and rejected the outside path. The thread-rows test covered Windows and WSL names. |
| G3-08 | `panel.mjs` kept b selected with b's text when the earlier request for a returned. |
| G3-09 | `git.mjs` parsed the one-line change with no numbered line 2. |

I ran 137 Node tests and four folder-tool tests, all passing. The same-read refusals and handled inputs in G1-02 no longer replay. The original model change in G2-01 no longer overtakes Enter. No build or window test in this review.

Part verdict: REVISE

## Implementation Response Round 2, part A

R2A-01 and R2A-03 accepted (M), R2A-02 accepted (P). The same rule as before: what pi refuses comes back to him, and one thing at a time goes to pi.

## Implementation Audit Round 2, part B

Seven findings. Five of the 22 repairs remain incomplete. Two further issues surfaced when checking the changes together. Probes and output are in `/private/tmp/alpi-astra/r2b/`. Each failure below occurred on its own.

1. **R2B-01 · G4-05 incomplete (02, 05, 12, rows 3, 4, 13). One failed save at quit can lose both the waiting message and the next draft.** Rare, but the most costly. In `quit.mjs` I queued “waiting” with p.png and typed “newer”. Normally both texts and the picture came back after restart. I refused just the first rename of ui-state.json with EPERM. The box reopened empty, “waiting” stood as sent and the driver never closed its pi. Refusing just the transcript rename also lost both texts. Writes now finish in order, but the first rejection at `app-store.ts:243–270` skips driver shutdown and the final save. `main.ts:1222–1227` quits anyway. In a separate run only the returned picture's rename failed. Shutdown reported success with no picture on restart (`json-file-store.ts:31–44`). Always close the threads and do the last save after a first error. Include returned pictures whose save failed, and propagate any remaining failure.

2. **R2B-02 · G4-11 incomplete (24, row 44). A repository tick can still replace the global list.** Uncommon, on going straight from General to Models during a slow scope save. In `scope-file.mjs` I delayed the window file's rename after picking App global. The last published state still showed Per repository and repo/one. Ticking repo/two wrote both repository models into pi's global settings, dropping global/only. Waiting for the page to catch up kept global/only. This used the page's actual selection and toggle logic and the supervisor's file writer. `app-store.ts:532–538,573–583,778–789` changes scope before the window hears of it. `App.tsx:2009–2019` sends just the folder and list. Bind the edit to the scope displayed with that list, or hold edits until the new scope and list are visible together.

3. **R2B-03 · Additional (24, 43, row 44). A short write erases repository settings.** Rare, on a full disk or interrupted write. In `settings.mjs` the same partial-write test used for transcripts wrote 16 bytes and raised ENOSPC during one model tick. The page reported the error, but the original High level, list and unrelated key were gone. `app-store.ts:2997–3007` orders edits yet writes directly over .pi/settings.json. Write the new contents beside the file and replace it only after the write succeeds.

4. **R2B-04 · Additional (04, 16, 17, rows 2, 9, 16). A sent attachment can go with the next question too.** Rare, on a quick switch during a slow save. In `picture-return.mjs` and `file-return.mjs` I held the rename that clears A's saved attachments, switched to B and back, then let the send finish. The picture reappeared and pi received it twice. With a document, pi got the path appended to both prompts. Without switching, the second prompt carried no path. `app-store-composer.ts:307,723–727` deletes the empty entry. `app-store.ts:1481–1491` then reads the previous file as if the box had never loaded. Keep a known-empty entry for a cleared box and let newer edits win over a late read.

5. **R2B-05 · G4-02 incomplete (19, row 21). A thread can stay stuck opening after its folder returns.** Rare, with a click during removal. `remove-readd.mjs` extends the removal test through re-adding A. Clicking A while removal waited left “This folder is just being removed” and one opening even after re-adding and selecting it twice. No prompt reached pi. Without the click it reopened. `app-store.ts:1358–1385` throws before the first await, so the finally deletes the opening before the rejected promise is inserted. Check removal before creating the opening, or register it before the check can fail.

6. **R2B-06 · G4-17 incomplete (49, row 45). Quitting during an answer leaves search one answer behind.** Repeatable when another thread is selected at quit. In `held-quit.mjs` “marigold” was searchable and on disk. After restart search still had “cinnamon” until I opened the thread. This happened both mid-reply and after the answer while a follow-up was awaiting acknowledgement. A normally completed reply passed. `app-store.ts:1916–1925` saves the transcript on sessionClosed but omits the preview, and line 1445 skips an existing lastAnswer. Save the latest preview on close for a loaded thread too.

7. **R2B-07 · G4-06 incomplete (02, 21, row 19). A zero-byte transcript is silently replaced.** Rare, after an interrupted save by the older version. In `empty-cache.mjs` a cut-off file stayed untouched with an error. A file cut off at byte zero was rewritten with empty rows, no warning, while the catalog still showed “old answer”. `json-file-store.ts:15–23` and `app-store.ts:2341–2347` treat empty contents as missing. Reserve the missing-file path for ENOENT and use the existing unreadable-thread behavior here.

The other 17 are repaired on these checks.

| Finding | Evidence |
| --- | --- |
| G4-01 | `races.mjs` started from 9201146. After interrupted removal, Alpha kept “private A” and B's draft stayed keyed to B. |
| G4-03 | Thread-store kept the original unreadable, empty and truncated UI files, named the failure and kept both threads available. |
| G4-04 | Two requests shared one read in `races.mjs`. The new question and answer survived restart. |
| G4-07 | Thread-store refused a removal, renamed the other folder and found both folders in memory and on disk. |
| G4-08 | Thread-store rejected damaged catalog lists and loaded the supported older format. |
| G4-09 | The failed UI replacement left the previous drafts on disk in thread-store. |
| G4-10 | Settings-store restored the shell and four other refused settings, showed the reason and checked the values after quit. |
| G4-12 | Settings-store kept both ticks and High during overlapping edits, and kept both changes to pi's own file. |
| G4-13 | Settings-store refused edits to truncated and array-shaped project settings, named the file and preserved its contents. R2B-03 concerns a write to a healthy file. |
| G4-14 | `model.mjs` confirmed the archived pi and subscription closed after either model result, before another refresh. |
| G4-15 | In `model.mjs` New resolved High to Off on an Off-only model. Both creation and pi's request used Off. |
| G4-16 | `previews.mjs` cleared the skill, extension and both paths on successful empty discovery. Thread-store kept the list on failure. |
| G4-18 | Terminal-panel passed keys and the long paste through xterm replay while suppressing replay answers. |
| G4-19 | Terminal-panel stopped the failed paste, showed the error and accepted the next input. |
| R2A-01 | `compact.mjs` restored the instructions once before newer words, also on disk, for both kinds of refusal. Success kept just the newer words. |
| R2A-02 | `late.mjs` kept “two” ahead of “three” and deferred reload. Delivery covered Stop and pi ending. `held-quit.mjs` returned the waiting text and picture once. |
| R2A-03 | `path-simple.mjs` and `path-alone.mjs` kept the pasted path in order and sent its picture once. |

All 85 tests in the nine focused files passed. The Windows closing guard matches the 21:21 source whose compilation and mutex test the chief reported passing. I checked its source and bindings here. No build or window tests in this review.

Part verdict: REVISE

## Implementation Response Round 2, part B

R2B-01 to R2B-06 accepted: 01, 05 T; 02, 03 S; 04 M; 06 P.
R2B-07, disagree unless P's test shows otherwise: a file of zero bytes holds nothing that could be kept, and pi's own file has the whole thread. Refusing it would lock the thread for nothing. P shows with the real pi that such a thread comes back complete from pi's file; if it doesn't, the finding is accepted.
From the full window run (109 passed, 1 failed, 9 skipped): since G2-07 a refused /model came back in front of newer text. This afternoon's rule holds again (criterion 4): a refused command without words of his (/model, /thinking, /status, /session, /reload, plain /compact) comes back only into an empty box; one with his words comes back before the newer ones. M.

## Implementation Audit Round 3

Two findings across rows 3, 16 and 44. I compared all 51 promises with the implementation record and the earlier probes. I found no further mismatch in the other 48 on the available evidence. The platform checks below are still due. Probes and output are in `/private/tmp/alpi-astra/r3/`. Both cases used files saved by the app.

1. **R3-01 · high · rows 3 and 16. A returned message can lose its only picture when the thread reopens.** Queue a follow-up with a pasted screenshot in A, switch to B and quit while pi is answering. Reopen A and press Enter as soon as the returned text is ready. In `reopen-checked.mjs` I held only the read of A's saved pictures. A had a usable model, no opening in progress and “look at my picture” in the box. The saved file had first.png. Pi received the words with zero images and the file ended empty. Adding second.png instead left just second.png. Waiting for the read first sent one image or kept both, respectively. Separately, `busy-picture.mjs` refused that read once with EBUSY. Even after waiting there was no warning, and sending erased the saved picture.

   `app-store.ts:1377–1378,1486–1495,2596–2599` ends the opening before the parallel picture read finishes and treats a refused read as empty. `App.tsx:605` then permits Send. `app-store-composer.ts:76–79,308–330` saves over the unread file and the late result is discarded. Keep Send and attachment edits behind the initial read for that thread. If it fails, preserve the file and show why. Keep the R2B-04 protection for a box already loaded and cleared.

2. **R3-02 · medium · row 44. One model tick can still replace the repository list while pi answers.** In `scope-stream-checked.mjs` I switched from App global to Per repository, delayed the window settings rename and let one ordinary reply fragment arrive. The published snapshot said Per repository but showed global/only. The Models page's own toggle for repo/two wrote `[global/only, repo/two]` to the project, silently dropping repo/one. With no fragment the page still showed App global and the project stayed intact. Waiting for the change to finish gave `[repo/one, repo/two]` as expected. No save failed.

   `app-store.ts:538–541,583–586` changes the scope before loading the matching models. The streaming update at lines 2297–2305 can publish that intermediate state. The new argument faithfully carries the displayed scope, but the list used to compute the edit belongs to the other scope. Publish scope and matching settings together or hold edits until both are ready.

### Part B and the owner's rules

- **R2B-01, 03, 05 and 06 pass.** In `quit.mjs` each separately refused replacement still closed pi and restored “waiting”, “newer” and p.png. `settings.mjs` preserved High, the tick and the unrelated key after a short write. `remove-readd.mjs` reopened the clicked thread and delivered the next message. `held-quit.mjs` found “marigold” before opening A after both interrupted and completed replies.
- **R2B-02 and 04 pass their original probes.** `scope-file.mjs` kept a repository tick local when moving to global. The settings tests covered both directions for ticks, default model and level, and the scope goes through both bridges. `picture-return.mjs` and `file-return.mjs` delivered the picture or path only once across a quick switch. The findings above cover a different published state and the first read after restart.
- **I accept the answer to R2B-07.** My earlier stand-in lacked pi's own history. P's `real-store-new.txt` with pi 1.9.0 shows both questions and replies and the tool result recovered from pi after a zero-byte cache, the answer searchable before opening and eight rows shown and saved after the next turn. The nonempty damaged copies were retained with a warning.
- **Refused commands pass.** `commands.mjs`, `compact.mjs` and the message-box tests agree with `continue-after-failure.spec.ts:475`. His title and compaction instructions return ahead of newer text. The six bare commands return only to an empty box. I found no other unannounced change to Close, archiving, open questions, file paths, disabled tree and worktrees, presets, Continue, usage or login behavior. A follow-up refused just after settlement still returns to the box as before.

### Verification and installation

I compared the changed sources with trial `aef87b7` and ran 55 tests in five individual unit files, all passing. No build, window run or installation by me. The builder records 124 driver, 189 unit, 110 window (9 skipped), 11 Rust and four folder-tool passes, with `check:tauri` successful. The packaged Mac check used the 21:35 state. The Windows builds recorded so far cover earlier revisions. The Mac copy loaded 274 threads and 285 saved files. I found no demonstrated loss of a thread, typed text or login in the update checks. The picture and setting losses above prevent signing off on data preservation.

- **Both, Mac first.** Use one final commit and keep each previous package. With the app closed, keep copies and compare protected thread, draft, attachment, login and settings hashes before and after, before reopening. Match installed backend hashes to each candidate. Run the installed pi and adapter checks in `REBUILD-PROTECTION.md`, including sign-in choices, both compactions and model switch on private test data. Recheck presets, Continue, usage and the two cases above. Record results and rollback, update the guide, memory card and maintenance copies, commit and push.
- **Mac.** Launch the packaged app from Finder. Check Starting, Open Folder disabled until ready, a failed start, quitting during startup, Remove, links, notification activation and theme after restart. Close during an answer, verify the app and children exit and reopen to the right history, search, last words and pictures.
- **Laptop.** The rehearsal wrote nothing. With app and pi stopped, match each of the six IDs to one file and its catalog folder resolved in WSL. Keep originals with the old version. Prove on copies that only the first-line cwd changes, later bytes match and pi counts the same 12, 33, 8, 4, 71 and 16 messages. Stop on ambiguity or a mismatch. Leave the unmatched file alone. Correct the six before first launch, then recheck IDs, folders and counts with the installed version. Check native simultaneous starts and restart during close, slow or missing WSL, pi and terminal folders, Linux attachment paths, shell by name, Unicode paste, no console flash, full browser sign-in URL, links, Skills folder and notification sound and click.

Left as it is — two simultaneous failures or hand-made files outside the supported formats add no finding.

Verdict: REVISE

## Implementation Response Round 3

R3-01 accepted (M), R3-02 accepted (S). The platform checks are taken over into the installation as listed. Windows compile of the round-3 state (`aef87b7`): passed, with its Rust tests, installer packed.

## Implementation Audit Round 4

Both round 3 losses are repaired. One low regression, no high or medium findings. I compared the sources and tests with `aef87b7`, including the two unit files outside the current index. Probes and output are in `/private/tmp/alpi-astra/r4/`.

**R4-01 · low · row 44, introduced by R3-02. A quick change of mind can leave the first scope selected.** In General, click Per repo and then App global while the first save is still in progress. In `scope-back.mjs` I delayed just the first replacement of ui-state.json. The new code showed and saved Per repo, including after restart. Reversing the two clicks also kept the first choice. The round 3 code kept the second choice both ways. Both versions passed when I let the first save finish before clicking back. Neither model file lost any choices. The selected scope is visible and one more click corrects it. Both buttons accept clicks at `settings-general-section.tsx:47–63`. At `app-store.ts:576–595` the first choice is still pending, so the equality check against the displayed scope drops the second request. Account for the pending choice before skipping a request, keeping scope and models together.

**R3-01 and R2B-04 pass.** I adapted the waits in `reopen-checked.mjs` and `busy-picture.mjs` because the saved picture is now read before pi opens. Send stayed off during the read. The first available send delivered the picture once. A second picture added during the read survived alongside the first. After one EBUSY, retrying showed the recovered picture without sending anything. The next send included it. In `busy-typing.mjs` newer words, the returned words and the picture stayed in A through a switch to B and restart.

`send-again.mjs` checked the renderer's Send conditions on store snapshots and delivered one prompt per case. Send recovered with an empty list, no file, a truncated file kept aside with a warning, a refused read retried by clicking the thread, a slow pi, and a switch away and back during that opening. `picture-return.mjs` and `file-return.mjs` held the save of a cleared box. It stayed empty and the next prompt carried neither the old image nor the old path.

**R3-02 passes the original case.** In `scope-stream-checked.mjs` a reply fragment during the save left the displayed global list paired with App global. The project kept repo/one. After the switch, a tick added repo/two beside repo/one and left the global list alone. In `scope-refused.mjs` I refused the scope save once in each direction while pi answered. Every published state kept the previous scope, model, level and ticks. The error was visible and both files and the choice after restart matched the originals.

**Verification.** I ran the two focused unit files, with 13 message-box and 8 settings-store tests passing. I ran no build or window tests. The builder's post-round-3 record shows 124 driver, 193 unit, 110 window and 11 Rust tests passed, with 9 window tests skipped as before and no failures.

Verdict: PASS

## Implementation Response Round 4

R4-01 accepted and repaired by the chief: scope changes go one after the other (`lastScopeChange` in `app-store.ts`), so the last click counts. New unit test "his last click on the scope counts", red without the repair in both directions; all 194 unit tests, the gate and the settings window tests run again. A low finding, repaired inside its row: no further round; the critic sees these lines with the installation.

## Decision-model check 3 (implementation)

State `all_faults_check_3.json`, model `liquid/d1-ultra-20261015`, call `gen-dec-1798476183-HKT5Yec7Kt8sP0ybJD2U`: criteria_not_met 0.22, scope_breached 0.07, scope_missing 0.22; cost $0.0003. No flag.

## Deployment Verification Audit Round 1

One medium finding about release verification. Criteria 3 and 5 pass. I found no evidence of lost data or a mismatch between the installed backends.

**D1-01 · medium · The last verified release was advanced to `5895a4e` without evidence for the installed compaction and model-switch checks.** Criterion 2 accepts the cheaper tests for the individual faults. The separate installed runtime checks in `REBUILD-PROTECTION.md` were also on the round 3 installation list. They matter here because the app changed how it handles compaction and how it starts pi in WSL. The unchanged pi and adapter versions and the real-pi driver run cover only part of that path. The laptop report at `deploy-evidence.txt:294–298` explicitly identifies the stock adapter check as baseline only. Opening an existing thread shows its current model but cannot establish that a switch after compaction persists in the intended resumed thread.

**Smallest remedy.** Keep the verified-release claim pending until the release record links the applicable results. Reuse evidence that already covers the same runtime and path. For any missing coverage, use private test sessions with the normally loaded adapter to verify manual and automatic summaries and the following tool turn. Confirm the model switch after two compactions on the current desktop build and through the native Windows backend into WSL, including the resumed ID and saved `model_change`. No change to the owner's threads or logins is needed.

### Checks accepted

- **Criterion 2.** I accept the named Windows gaps as unverified on the laptop. These are links, Skills folder, notification sound and click, full browser sign-in URL, Linux attachment paths, shell by name, Unicode paste and slow or absent WSL. The packaged Mac notification click and typing in its terminal were also untested. The click fault concerned Windows, and the terminal behavior has cheaper tests. I would require no additional native run for those items. The laptop log does show a single window across repeated starts, restart during closing, pi and the terminal shell in the selected folder, and exit. The count by process name found pi while open and none after closing.
- **Criterion 3, Mac.** The shared catalog matches the backup on all 274 thread IDs, 5 archived and 12 folders. Its differences are answer previews and timestamps. I reproduced the thread-file mark `d9f3a5bddf507020`. In the active `com.alamelu.pi.tauri` data, all 35 attachment files and 41 transcripts match the kept copies byte for byte. The draft matches and only `lastViewedAtBySession` changed in the window state. Login, settings and model marks match.
- **Criterion 3, laptop.** The closed-app check and copies precede the correction. Comparing the three per-file reports in `deploy-evidence.txt` gives six corrected IDs, four in alamelu, one in lazydata and one in pocketdoc. The counts stayed 12, 33, 8, 4, 71 and 16, with identical marks after the first line. The unlisted seventh file stayed put. The installer reported unchanged threads and window state. The final report still has six threads, the eight-character draft and matching login, settings and model marks.
- **Criterion 5.** HEAD on main is `5895a4e`. The remaining diff contains the installation and rebuild notes. Both Mac bundles passed deep strict signature verification. The current backend's full SHA-256 matches the laptop output at line 110. The prior Mac bundle is present and the Windows installer log confirms the prior app was kept. All 32 Mac kit files match their manifest, including the updated rebuild notes. The laptop records both kits matching.
- **R4-01.** The repair queues scope changes through `lastScopeChange` before comparing the requested scope with the current one. A rejection releases the queue. The new test delays the first save in each direction and checks the final click in memory and on disk. I reviewed the code and test without running either.

I used read-only Mac checks and the supplied laptop log. I did not launch the app or access the laptop, relay or bucket.

Verdict: REVISE

## Deployment Verification Response Round 1

**D1-01 accepted.** I had taken those checks over in round 3 and then left them out because pi had not changed; the app's way to pi had. Run now on both machines through the installed backend: manual and automatic compaction, a tool turn after each, closing and starting again, model switch after two compactions with the saved `model_change`, same thread id and file. Results in the implementation record, scripts and output in `documents/release-evidence/all-faults-20261228/`. Reused: the window test of tonight's final set, and the Cursor adapter's own summary of 27 December (same pi and adapter). The rebuild notes now say that these checks belong to every release and where the scripts are.

## Deployment Verification Audit Round 2

**D1-01 closed. No new findings.** I ran `mac.sh` once against the installed backend with private data and the local sample model. It reported `ALL OK` and exit 0. I reviewed the supplied Windows Node → `wsl.exe` → pi run without accessing the laptop. Both used backend `9f9779d36ab042cf7803…`, matching the installation verified in round 1.

All 13 recorded model requests matched across my run, `mac.txt` and `windows-wsl.txt`. Manual and automatic compaction each produced a 212-character summary from two requests with no tools. Pi read the marker successfully before compaction and after each one. After restarting the backend, the check selected the same thread ID, found the saved `model_change` and received a reply from `sample-b` with the summary in context. The session remained in one file with the same name and ID. The file check establishes that the line count grew, without comparing the earlier lines byte for byte.

I accept the recorded desktop window test and the 27 December Cursor summary result for unchanged pi 1.9.0 and stock adapter 0.5.3. This release exercised the changed backend paths on both machines with the adapter loaded. The new rebuild note retains those checks for every release. No live Cursor request was authorized or made in this review.

Verdict: PASS
