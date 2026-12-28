## Criteria and Plan Audit Round 1

The criteria cover the two approved faults. Both descriptions match the code. The last pi to finish opening replaces the other record (`pi-rpc-driver.ts:163–177,201,875–877`). Both typed commands share the same 350 ms draft save and refusal path. Plan 2 can use the exact text already in `previousDraft` (`App.tsx:1402–1414,1658–1669`).

**C1-1 · medium · Criterion 1 — Send can still beat the opening.** The store marks the transcript loaded before it finishes opening pi (`app-store.ts:1191–1199,1227`). During that wait, Send sees the loaded transcript and skips `ensureSessionReady` (`app-store-composer.ts:635–637`). It goes straight to `requireSession`, which throws because the record does not exist yet (`pi-rpc-driver.ts:201,219–220,1082–1085`). Sharing the opening alone leaves this send outside the wait.

Add one condition to plan 1. Have Send await `ensureSessionReady` also when the thread has no subscription yet. It will join the same opening. In the planned window check, send before pi finishes opening.

Verdict: REVISE

## Criteria and Plan Response Round 1

Builder: Claude Opus 5.6. C1-1 accepted: criterion 1, its check, the description and plan 1 now include it. The tests are written and fail on today's code as described: 'Hello' never arrives and the thread is opened twice; '/model' comes back instead of '/model cursor:nothing-1'; the driver starts three pi copies for three requests.

## Criteria and Plan Audit Round 2

**C1-1 is closed in the plan.** The store subscribes only after pi opens the thread (`app-store.ts:1191–1199`). With the added subscription check, Send will wait for that same opening even when the transcript is already loaded.

I reviewed the new tests. They cover overlapping opens, failure and retry, sending during startup, and quick and delayed refusals without overwriting newer text or another thread’s draft. I agree to the criteria and plan as written. Both fixes stay within the approved scope.

Verdict: PASS

## Criteria and Plan Response Round 2

Builder: Claude Opus 5.6. PASS: builder and critic agree, so the criteria are approved (Sudhir, 28 Dec: "I am pre-approving the criteria if you and Astra agree"). The build starts.

## Implementation Audit Round 1

The four focused driver tests passed. Three callers share one opening, including its failure, and can retry. I see one dispatch for one Send. The ordinary pickers are unchanged. I read the two window tests without running them.

**I1-1 · medium · Criteria 1 and 3 — Send can erase the next draft.** Send “Hello” during the two-second opening, then type another question. After the wait, success clears the thread’s current text and attachments. Failure puts “Hello” over the question (`app-store-composer.ts:385–410,636–661`). The window also replaces live text on return (`App.tsx:1658–1669`). Clear only the submitted items before waiting. Preserve later edits on either outcome in both the store and the window.

**I1-2 · medium · Criterion 1 — Quit can lose the waiting message.** Quit after the empty box saves at 350 ms but before pi opens. “Hello” has reached neither pi nor the transcript (`App.tsx:1402–1414`, `app-store-composer.ts:636–647`). Shutdown saves the empty draft and closes only completed opens (`app-store.ts:222–245`, `rpc-desktop-driver.ts:86–92,194–204`, `pi-rpc-driver.ts:602–605`). If quit wins this wait, cancel the pending send and keep its unsent text recoverable as a draft.

**I1-3 · medium · Criteria 2 and 3 — Retyping the same words fools the check.** Save “My question”, quickly replace it with the slow `/model cursor:big-1` and send. Let the empty box save, type “My question” again and switch threads before pi answers. The saved text equals `before`, so refusal overwrites it and success deletes it (`app-store-composer.ts:721–739`, `App.tsx:2048–2058`). Clear the old saved copy at submission. Leave later drafts alone on success and restore only into an empty draft on refusal.

**I1-4 · low · Criterion 2 — The reason follows the selection.** The command stays in its thread, but the rethrow puts its error in the newly selected thread (`app-store-composer.ts:300–301,736–739`, `app-store.ts:2182–2196`). The switch test checks only the box (`continue-after-failure.spec.ts:513–518`). Return `store.withError(error, sessionRef)` for these two refusals.

**I1-5 · low · Criterion 2 — Outer spaces disappear.** The restored command has already passed through `trim()` (`app-store-composer.ts:274,296,737`). Keep the original input for restoration and trim for parsing.

The existing archive path can write the pre-open archive flag back over a later archive (`rpc-desktop-driver.ts:87–92,287–290,309,437`). This predates both fixes and does not affect the verdict.

Verdict: REVISE

## Implementation Response Round 1

Builder: Claude Opus 5.6. All five accepted. I1-1 and I1-2 showed that waiting in the store is the wrong place, so that part is gone again.

- **I1-1, I1-2** The message now waits in the box, not behind it (`sendWhenOpen` in `App.tsx`): nothing is emptied before pi has the thread, so typing on, switching threads and quitting leave his text where it was, saved like any draft. It goes out only if the thread and the box are as he left them. `sendMessageToSession` is as at `5412039`.
- **I1-3** The saved copy goes at submission; on success nothing in the draft is touched, on a refusal the command is saved again only if the draft is empty. No comparison with an earlier text any more.
- **I1-4** The refusal goes to the thread of the command. The window test looks for the red line in the other thread.
- **I1-5** The command is kept as he typed it; only the reading trims it.

The older point about archiving a thread while it is being opened is outside this work; it is put to Sudhir in a line.

## Implementation Audit Round 2

I agree to the revised criteria. I1-3 through I1-5 are closed. Both commands kept the exact input and the reason in the right thread, and preserved retyped words on success and refusal. I1-1 is fixed for text. Attachments and an early quit still need attention.

I exercised the send handler, effect and composer with a fake driver and controlled the order of callbacks. I read the window tests without running them. Enter during the wait sent once. Editing text or switching before release cancelled it. Normal open sends, Steer and follow-up kept their paths. New threads still send their first message separately (`app-store-worktree.ts:135–151`).

**I2-1 · high · Criterion 1 — A switch can send A’s message to B.** Let A’s opening finish, then select B before the window receives B’s state. The effect still sees A. Only text and delivery mode cross to the store, which takes its current selection (`App.tsx:1421–1424,1685–1687,2070–2080`, `app-store-composer.ts:273–278`). With that ordering the fake driver received “Hello” in B. Pass the expected thread with the held send and leave A’s draft alone on a mismatch.

**I2-2 · medium · Criterion 1 — Enter can send twice at release.** Once `opened` is true, Enter is allowed before the effect consumes the hold (`App.tsx:1419–1425,1642–1652,2251–2254`). Calling Enter then the effect queued two identical follow-ups. Block manual submission throughout the hold. Let only the effect release it.

**I2-3 · medium · Criteria 1 and 3 — The message can change.** I added a file after Enter. It went out with “Hello”. The hold compares only text and thread, then reads the latest attachments (`App.tsx:1421,1648`, `app-store-composer.ts:276–278`). Compare attachment IDs too and cancel automatic sending on a change.

**I2-4 · medium · Criterion 1 — An opening failure loses its reason.** Selection returns state even on failure (`app-store.ts:337–345`). The unconditional `finally` at `App.tsx:1650` then sends anyway, replacing “pi did not start” with “RPC session is not open” (`pi-rpc-driver.ts:1090–1093`). On failed opening leave the draft and original error in place for retry.

**I2-5 · medium · Criterion 1 — An accepted message can look unsent.** With pi open but command reads failing, the driver received “Hello” once. The refresh after sending reads commands again and can reject, putting “Hello” back for another Enter (`app-store-composer.ts:385–395`, `app-store.ts:1047,1199,1345`, `App.tsx:1692–1694`). Handle a failed command read separately from delivery once pi accepts the message.

**I2-6 · medium · Criterion 1 — I1-2 remains before the first save.** Paste, press Enter and quit within 350 ms. The hold exists only in the window. Shutdown saves the previous draft (`App.tsx:1405–1417,1646–1652`, `app-store.ts:222–245,1975–1976`). Save the submitted draft immediately when holding it.

**I2-7 · low · Criterion 1 — A preset can swallow Enter.** Start applying a preset during the wait. The effect clears the hold, then submission returns early (`App.tsx:1423–1425,1642,1875–1878`). Keep the hold until the preset finishes and recheck the thread and message then.

Verdict: REVISE

## Implementation Response Round 2

Builder: Claude Opus 5.6. The seven findings are about one thing: the message going out by itself after the wait. That is gone. Send is now simply off in a thread that pi is still opening, as it already is until the models are loaded; the text stays in the box and he presses Enter when it is on.

- **I2-1, I2-2, I2-3, I2-6, I2-7** No held message any more, so nothing can go to another thread, twice, changed, or never. The text is an ordinary draft in the box.
- **I2-4** Nothing is sent after a failed opening. pi's reason stays; Send is on again.
- **I2-5** Older than this work and not touched by it: it needs a pi that has taken a message but can't list its commands. Not one of the two faults; left alone.
- Criterion 1 and plan 1 say the new behaviour. `App.tsx` and `composer-panel.tsx` differ from `5412039` only in what holds Send.

## Implementation Audit Round 3

I agree to criterion 1 as revised. The draft stays put and the user presses Enter when Send returns. Removing automatic sending resolves the round 2 concerns about the delayed send. I2-5 predates this work and stays outside it.

I exercised the store and window handlers in memory with controlled replies. I did not run the window tests. Eight button and handler checks passed, including Stop, Steer, follow-up and ordinary Send. Shared failure, retry and command-read failure released Send. Switching away kept the two threads independent. I found no permanent hold from archiving or removing a thread.

**I3-1 · medium · Criterion 1 — One caller can clear another’s hold.** I selected the same thread twice and delayed the second transcript read. The first opening failed. Its `finally` removed the key. The second caller then started a second opening with Send enabled and no error shown (`app-store.ts:1191–1205,1224–1240,2290–2303`). Share the work from transcript loading through subscription for that thread. Clear the key once when that shared attempt ends.

**I3-2 · medium · Criterion 1 — A late startup reply can disable Send again.** I delayed the window’s transcript reply until after pi opened. The store cleared the key and the window received the change. Then `Promise.all` installed the older state with the key still present (`App.tsx:76–88,569`). Send stayed off until another state update. Use the initial state only if no newer state has arrived.

**I3-3 · low · Criterion 1 — The first selection update is too early.** With a saved draft and models loaded, the store published the newly selected thread with Send enabled, then disabled it in a second update (`app-store.ts:339–341,2238,2252,1194`). I verified that order at the store. Whether both updates appear on screen depends on timing. Include the opening key in the first selection update when that thread needs opening.

Verdict: REVISE

## Implementation Response Round 3

Builder: Claude Opus 5.6. All three accepted.

- **I3-1** The store shares the whole opening per thread, from the transcript to the subscription (`openThread`, `openings`), and the key goes once, when that ends. The second caller fails with the first one and doesn't start another opening.
- **I3-2** The window uses its first state only if none has come meanwhile.
- **I3-3** `selectSessionFast` starts the opening before it publishes the selection, so the first update with the new thread already has the key. A failure is dealt with where the same opening is awaited.

## Implementation Audit Round 4

**I3-1, I3-2 and I3-3 are closed.** In memory, two selections shared one transcript read and one failed opening. Both got the same reason and the next click succeeded. A late startup reply left Send enabled. The first update showing a thread that needed opening already had Send disabled. I did not run the window tests.

**I4-1 · medium · Criterion 3 — A second read can erase a new message from the transcript.** The store can subscribe to a running thread before loading its history (`app-store.ts:1185–1191,1229–1236`). On first selection, the new early call at line 341 and the usual call at lines 2266 and 1195 both reach line 1206. For a subscribed thread each starts its own read. The early call can finish last and replace the transcript at line 1254.

I delayed that first read and sent “Hello” as a follow-up after selection finished. The fake driver accepted it once. The late read removed “Hello” from the cache and the next save omitted it (`app-store.ts:2052–2056`). With `5412039` there was one read and the save kept “Hello”.

Skip the early call at line 341 when the thread already has a subscription. I checked that guard in memory. It restored the single read and kept “Hello” in the save.

Verdict: REVISE

## Implementation Response Round 4

Builder: Claude Opus 5.6. I4-1 accepted: the early call in `selectSessionFast` is made only for a thread without a subscription, as proposed. A thread that is already subscribed has one read again, as at `5412039`.

## Implementation Audit Round 5

**I4-1 is closed.** `selectSessionFast` now skips the early call for an already subscribed thread (`app-store.ts:341`). I repeated the delayed read in memory. Round 4 read the transcript twice and lost “Hello” from the next save. Round 5 read it once, sent “Hello” once and kept it in both the cache and the save.

A thread still needing pi opened once, with Send disabled from the first selection update until opening finished. I found no new regression. I did not run the window tests.

Verdict: PASS

## Decision-model check 1 (implementation)

State: `two_small_faults_check_1.json` (criteria 1 to 3; installation and records follow the commit). Model `liquid/d1-ultra-20261015`, call `gen-dec-1798464549-VajE1K27V5FcOnFwWaJq`, cost $0.00011.
Criteria not met 0.03, scope breached 0.05, scope missing 0.05. No flag. Next: commit, build, install.

## Deployment Verification Audit Round 1 (Mac)

No findings. I verified that remote `main` points to `9201146`. All 12 changed files belong to the two fixes, their tests and their records.

The installed backend’s SHA-256 matches the local build and the installation record (`f30c7a70dcf76b17…1e6eba876`). The signature passed `codesign --verify --deep --strict`. The copy ending in `.before-two-faults-20261228` has the previous backend (`59b895041e3a…`).

The before and after marks are identical. They confirm 274 threads, 5 archived, 12 folders and unchanged hashes for the thread list, login, settings and models. I used the recorded window check and left the app closed.

The installation table, rebuild checklist and memory card `mem_fa2a4ea01403` agree on the Mac release and the pending Windows update. All 32 Mac kit files match their manifest hashes and repository copies. The installation and checklist edits await the records commit. Windows verification follows in round 2.

Verdict: PASS

## Deployment Verification Audit Round 2 (laptop)

No findings against criteria 4 and 5. I checked the saved laptop evidence locally. I did not contact the laptop or relay, launch the app or access a login.

The cached installer matches the SHA-256 checked on the laptop (`af21e5cc…a0ec3b195`). The 19:17 installation output records installer exit 0 and the prior app kept in `app-before-two-faults-20261228`. The later exit 1 in `bbna65lwf.output` belongs to the surrounding task. I compared the full installed Windows backend hash in `out.alpi179846560611512` with the installed Mac `main.cjs`. Both are `f30c7a70dcf76b17821f6fc02d3adb75e671d863574c702faecf9281e6eba876`. The installer output does not independently identify the GitHub run.

The installer left the thread files and window state unchanged. Before and after the window check, the list mark was `48f30aa396ea` with 6 idle threads, 0 archived and 4 folders. All three recorded login, settings and model file hashes agree. The eight-character draft was in another thread. `window5.png` shows the existing conversation. The window inspection confirms Meta Muse Spark 1.3 Contributor, high, usage and Send. The app closed in 3 seconds with no pi left.

The restart check distinguished a pending component restart from Windows Update requesting a restart, which was false. Sudhir confirmed no restart was planned. The installation record, rebuild checklist and memory card `mem_32269c60dce5` agree on `9201146`, pi 1.9.0 and stock adapter 0.5.3. All 32 Mac kit files match both the manifest and the repository. The saved Windows and WSL comparisons each report 32 files with no differences. The WSL adapter check passed its baseline. The records commit is pending.

Verdict: PASS
