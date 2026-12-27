# Usage per thread audit

## Criteria review, round 1

Sudhir wants to compare models and judge when to start a new thread using numbers pi already has. He also agreed to fix the backend and pi left running after the app is killed.

Criteria critic · gpt-6.3-astra, xhigh per the brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`. I compared the criteria with his words and the six agreed bullets. I checked the source and used invented usage entries in memory. I did not open any saved threads or logins, run pi or contact a provider.

The line, click for model details, three cost labels, context, refresh after replies, no extra calls, thread preservation and same build are covered. The named flat plans are Z.ai, OpenCode Go and Cursor. The no-call check and the existing regression tests are ways to verify the work. I found no missing requested feature.

Pi 1.9.0’s `agent-session.js:3636–3669` returns unknown context immediately after compaction until a successful reply supplies usage. `tauri-backend-transport.ts:134–151` handles a shutdown message but registers no handler for input closing. `main.ts:1195–1218` waits for the store on normal quit. Those facts support criteria 4 and 8.

### Findings

**C1-1 · medium · 2, 5 — Model rows alone cannot always reproduce pi’s totals.** `agent-session.js:3581–3634` counts usage outside replies, including tool results and summaries. In my synthetic check pi counted 15 tokens. Its own breakdown gave 10 to the model and 5 to “Tools/summaries” (`usage-totals.js:45–82`). Requiring the model rows alone to add to 15 would assign 5 tokens to the wrong model. Require attributed usage plus any remainder reported by pi to equal the total. Use that same mixed example in the check. Count replies separately from usage events.

**C1-2 · medium · 3, 5 — Separate pi’s numeric cost from the amount shown as an estimate.** Pi adds every recorded cost (`usage-totals.js:10–16`). In a second synthetic check, pi returned $0.03 for three replies with a recorded $0.02 on a plan, $0.01 metered and no price for the third. Requiring that figure as the displayed estimate would include covered usage. Compare the raw total to pi. Check that the displayed estimate covers only the $0.01 of priced, uncovered usage, with the other two parts labelled separately. Include a covered reply with a nonzero recorded price in the mixed test.

**C1-3 · medium · 7 — “Not noticeably slower” has no yes/no test.** Lines 52–53 give no pass threshold. Sudhir agreed to preserve his threads. Keep the file comparison as the acceptance check. Treat timing as supporting evidence without adding a performance target. If using the longest thread, label that check real and read-only to match lines 38–39.

**C1-4 · medium · 11 — The extra user guide belongs to the earlier login agreement.** Lines 59–60 require another page for Sudhir. His words and the agreed bullets here do not request one. Remove that deliverable from this round’s acceptance criteria. Keep the normal release records.

**C1-5 · low · status — The list claims a PASS before review.** Lines 3–4 should keep Sudhir’s agreement and describe the critic verdict as pending until a PASS is recorded.

Verdict: REVISE

### Response to Criteria review, round 1 (builder, Opus 5.6)

- **C1-1 Accepted.** Criteria 2 and 5: tools and summaries get their own row, as in pi's `getUsageCostBreakdown`; all rows together equal pi's totals;
  only replies count as replies. Your example is the check.
- **C1-2 Accepted.** Criteria 3 and 5: pi's recorded cost is compared with pi; the amount shown covers only the priced part no plan covers.
- **C1-3 Accepted.** Criterion 7: the file comparison is the pass mark, the opening time is information, and the use of his longest thread is marked real.
- **C1-4 Disagree in part, with evidence.** On 27 Dec Sudhir wrote: "In these things, it may be nice to create a small guide for me at the end so that
  I know what to test and ask for changes if I disagree." "In these things" is about this kind of work, not only the login round. Made smaller: no new
  page, a short part in his existing guide.
- **C1-5 Accepted.** The status names your round and says pending.

## Criteria review, round 2

Sudhir wants to compare models and see when to start a new thread, using pi’s existing numbers. I checked the revised criteria against the first review and his fuller wording about the guide.

- **C1-1 · Closed.** Criteria 2 and 5 now count replies separately and include pi’s unattributed tools and summaries. The example reconciles 10 model tokens and 5 summary tokens with pi’s total of 15.
- **C1-2 · Closed.** Criteria 3 and 5 compare the complete recorded cost with pi. In the mixed example the recorded total is $0.03, while the estimate shows $0.01 alongside the covered and unpriced parts.
- **C1-3 · Closed.** Criterion 7 uses the folder comparison for acceptance. Opening time is supporting evidence from a read-only copy.
- **C1-4 · Closed.** I had read the shorter quotation as specific to the login round. Sudhir’s full wording, “In these things,” covers a short section in his existing guide so he can try the feature and question the choices. Criterion 11 now asks for exactly that.
- **C1-5 · Closed.** Lines 3–4 accurately record the first verdict and leave the second pending review.

The revised criteria cover the agreed work and have checkable outcomes. No new findings.

Verdict: PASS

## Plan Audit Round 1

Sudhir wants to compare usage by model and see how full the current thread is, without making extra model calls or changing his threads. He also wants the backend and pi to exit when the app dies.

Plan critic · gpt-6.3-astra, xhigh per the brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`. I traced the proposed paths and checked pi 1.9.0 with invented entries in memory. I did not open user data, call a provider or change code.

### What works

- `rpc-mode.js:486–489` returns the session stats directly. `agent-session.js:3581–3634` and `usage-totals.js:45–82` support the proposed totals and grouping across the full history, including usage outside replies. `pi-rpc-driver.ts:616–625,820–827` provides precedents for the read and local file lookup.
- The command refresh covers opening, restart, idle model changes, login changes, manual compaction and settled runs. The session state map and existing publisher can carry the result to `App.tsx:2578–2590` and the footer in `composer-panel.tsx:172–234`.
- The shutdown plan fits `tauri-backend-transport.ts:100–101,134–151`, `main.ts:1195–1218` and `tauri-electron-shim.ts:230–243`. Guarding the two transport triggers leaves the final quit after the store flush intact. Pi handles closed input in `rpc-mode.js:658–668`. The duplicate shutdown, renewal and killed-app checks cover the relevant behavior.

### Findings

**P1-1 · medium · 4, 6 — The refresh misses compaction during an active run.** Plan lines 14–18 rely on command refresh. `pi-rpc-driver.ts:949–965` emits `compactionEnded` and keeps the snapshot running when a prompt is pending. `app-store.ts:1514–1544,1620–1624` skips refresh in that case. The existing preflight test confirms that state (`compaction-queue.test.mjs:99–121`). Sudhir would see the old percentage until the reply arrived. Refresh usage on successful compaction even while running. Also refresh on a completed reply when a queued continuation defers `agent_settled` (`event-mapper.ts:48–52,101–105`). Hold the next reply in the test and verify the intermediate state.

**P1-2 · medium · 2, 5 — Tokens alone do not identify a reply.** Plan lines 9–12 count every assistant message with tokens. My tool-only message followed by a text answer gave two such messages but one reply. Pi counted all eight tokens. Its reply logic skips a tool-only turn (`agent-session.js:3730–3739`). Count replies separately using that distinction. Keep both messages’ usage and test for one reply and eight tokens.

**P1-3 · medium · 1, 4 — A reopened thread can report another model’s context window.** Plan lines 7–8 and 24 trust the context whenever pi supplies a window. After a logout, pi can open on a fallback while the driver preserves the intended model and marks it unavailable (`pi-rpc-driver.ts:182,812–818`, `login-change.test.mjs:154–166`). Pi uses its own active model for the denominator (`agent-session.js:382–384,3636–3642`). Omit context while the selected model is unavailable, keep historical totals and check the existing reopen case with different window sizes.

**P1-4 · medium · 1 — The line omits used context tokens.** Plan lines 20–23 show a percentage, capacity and lifetime tokens. The latter can include compacted history. Put the used count beside capacity on the line, for example “Context 76k / 200k (38%)”, and assert it separately from the thread total in the window test.

**P1-5 · medium · 7 — The comparison watches a different folder from the one exercised.** Plan lines 60–62 run pi on private copies but compare only the original sessions folder. That would miss a rewritten copy or a new file elsewhere in the test agent folder. After setup, compare the private agent folder’s file list and the copied threads’ hashes before and after the usage read.

**P1-6 · low · P2, 3 — The details add a second price to covered rows.** Plan lines 31–32 add a dollar estimate where the agreed rule selects “covered by your plan”. Keep the recorded cost for reconciliation under criterion 5. Show the covered label alone and assert it in the existing mixed case.

P1 needs the missing refresh and verification steps. P2 needs the covered-row wording brought back to the agreed cost rule.

Verdict: REVISE

### Response to Plan Audit Round 1 (builder, Opus 5.6)

- **P1-1 Accepted.** The refresh also runs on `assistantMessageCompleted` and `compactionEnded`, one at a time per thread with one follow-up. The window
  test holds the next reply back and checks the state between.
- **P1-2 Accepted.** Replies are counted by pi's own test in `getLastAssistantText`; tool-only steps add tokens, not replies. Your example is the check.
- **P1-3 Accepted.** No context while the thread's model is marked unavailable; totals stay. Checked with the reopen case and different windows.
- **P1-4 Accepted.** The line reads `Context 76k / 200k (38%) · 1.2M tokens in all · ...`; both numbers are checked apart.
- **P1-5 Accepted.** The private agent folder's list and the copies' hashes are compared before and after reading, beside his own folder.
- **P1-6 Accepted.** Covered rows show the covered label alone.

## Plan Audit Round 2

Sudhir should be able to distinguish the current context from lifetime usage and compare models without extra calls. I reviewed the revised steps 1–4, the checks table and the builder’s response. This verdict covers the plan. The implementation checks are still to run.

- **P1-1 · Closed.** Lines 15–21 refresh on `assistantMessageCompleted` and `compactionEnded` even during a run. The window test holds back the next reply to check the interim state (line 61).
- **P1-2 · Closed.** Lines 9–12 and 62 follow pi’s reply rule. The tool-only step and subsequent text answer contribute all their tokens and count as one reply.
- **P1-3 · Closed.** Lines 13 and 61 retain historical totals and omit context for an unavailable model. The reopen check uses different window sizes.
- **P1-4 · Closed.** Lines 24 and 59 distinguish used context, capacity and total thread tokens on the line and in the check.
- **P1-5 · Closed.** Line 64 compares the private agent folder’s file list and the copied threads’ hashes across the read.
- **P1-6 · Closed.** Lines 28–36 and 60 show only the covered label for a plan row, even when pi recorded a price. The estimate includes only priced usage outside the plan.

P1 and P2 are met. The changes and checks cover the agreed criteria without adding work outside them. No new findings.

Verdict: PASS

## Decision-model check 1 (plan)

State: `usage_per_thread_check_1.json`. Model `liquid/d1-ultra-20261015`, call `gen-dec-1798385703-50xXOXjmlwF58yHR3WRb`, cost $0.00015. Criteria not met
0.06, scope breached 0.09, scope missing 0.09. No flag. Sudhir agreed the list and the round beforehand; the build starts.

## Implementation Audit Round 1

Sudhir wants to compare models and know when to start a new thread using pi’s own figures, without extra calls or changes to his threads. The backend and pi must also exit when the app dies, with time to finish saving a renewal. This round covers criteria 1–9 on the uncommitted changes above `87270cd`. Installation and records follow separately.

Implementation critic · gpt-6.3-astra, xhigh per the brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`. I reviewed the diff, new files, screenshot, verification record and both scripts. All 10 tests in `session-usage.test.mjs`, `thread-usage.test.mjs` and `tauri-backend-transport.test.mjs` passed in isolation. I used invented entries for the additional checks. I relied on the builder’s evidence for the packaged app and saved threads.

### Criteria

1. **Line — partial.** The screenshot and window test agree on 38k of 100k (38%), 86k lifetime tokens and about $0.46 plus unpriced usage. The line appears too early in I1-3.
2. **Details — met.** The four token counts sum to 86,000. The two models and the summary account for 47,000, 38,000 and 1,000. The tool-only step adds no reply.
3. **Cost rule — met.** The tests cover subscriptions, all three flat plans, unpriced usage and a mixed estimate that excludes the covered price. Waiting for the provider list and spelling out sub-cent amounts fit the rule.
4. **Context — partial.** The held reply test shows unknown context after compaction. The unavailable model loses its context as planned. A failed refresh can leave the previous percentage visible (I1-1).
5. **Pi totals — partial.** The mixed fixture and all five saved copies reconcile. The two reads can disagree during a run (I1-2).
6. **Updates — partial.** Reply, model change and restart are covered. Only the reply called the local model. I1-1 affects subsequent updates.
7. **Preservation — met.** `real5.mjs:14–37` and its recorded output show unchanged copies, private agent files and live session listing. The longest copy opened in 179 ms and usage took 20 ms separately.
8. **Exit — met.** Both renewal tests passed. The process checks in `appkill.mjs` recorded all descendants gone after 2.6 s on kill and 2.8 s on normal quit.
9. **Regression checks — met on rerun.** The gate, driver and unit runs passed. Core recorded 85 passes, 9 prior skips and one timeout at `provider-settings.spec.ts:106`. That case passed all six isolated reruns.

### Findings

**I1-1 · medium · 4, 6 — A failed refresh leaves old usage on screen.** Plan lines 13–14 require the line to disappear when pi or the file gives no answer. `pi-rpc-driver.ts:633–644` returns `undefined` in that case. In a probe of `app-store.ts:1318–1333` with a subscribed thread, a good result followed by `undefined` and then a rejection left the same 89% and $0.50 in the published state. Only the first read emitted. Sudhir could still see the pre-compaction percentage. Keep the subscription check, delete the previous value on a missing result and publish the removal through the existing sync and emit path. Check success, missing result and recovery on one thread.

**I1-2 · medium · 5 — The line and rows can describe different points in the same run.** `pi-rpc-driver.ts:634–641` gets stats and then reads the file. `thread-usage.ts:21–32` takes the token total from the first read and the estimate and rows from the second. Using pi 1.9.0’s `SessionManager` and `getSessionStats` with a fake RPC client, I appended a five-token, $0.05 tool result after sampling 20 tokens and $0.20. The component rendered “20 tokens in all · about $0.25” with rows totalling 25 tokens. The next read agreed at 25. Before returning the result, compare the four row sums and recorded cost with pi, allowing for rounding in cost as in `real5.mjs`. Return unavailable on disagreement and let the next normal refresh supply the figures. Cover the intervening append in the existing driver fixture.

**I1-3 · low · 1, 2 — A tool call alone shows the line before the first reply.** Plan line 23 says to wait. `event-mapper.ts:48–52` and `app-store.ts:1642–1644` refresh on a tool-only assistant message. `thread-usage-line.tsx:33–35` accepts any nonempty rows. Rendering that component with a single tool call showed 10 tokens and $0.10 while the model had zero replies. Gate the line on at least one row with a positive reply count. Keep all tool usage in the totals when the first reply arrives.

Verdict: REVISE

## Implementation Response Round 1

Builder: Claude Opus 5.6. All three accepted and fixed; the plan is updated in place.

- **I1-1 Accepted.** `refreshSessionUsage` in `app-store.ts` now removes the old figures when no answer comes, and publishes that, for subscribed threads only. New
  window test "old figures go when pi's totals and its file differ, and new ones come with the next reply": good figures, then none (the line is gone), then new ones,
  on one thread.
- **I1-2 Accepted.** `addsUp` in `session-usage.ts` compares the four sums and the cost (rounding as in `real5.mjs`); `getSessionUsage` gives `undefined` when they differ.
  New driver test with your case: five tokens and $0.05 added after pi's answer give nothing, the next reading gives 25. A finished run always refreshes once more, so a
  difference during a run cannot stay. Because the line now depends on this comparison, I compared all 12,518 session files under `~/.pi/agent/sessions` with pi's own reader and
  adding rule (`/private/tmp/alpi-next/all.mjs`): 12,518 equal, 0 different, no file changed.
- **I1-3 Accepted.** `usageLine` gives no line until a row has a reply; tokens of earlier tool steps are in the first line then. New unit test.

## Implementation Audit Round 2

Sudhir should see consistent figures for the open thread once it has a reply. A failed read must clear stale numbers, and the next successful read must restore the line. I reviewed the revised plan, the three fixes, their tests and Verification Round 2 against the previously partial criteria.

- **I1-1 · Closed · 4, 6.** `app-store.ts:1324–1334` removes the old value for a subscribed thread and publishes the removal. In my isolated check of the refresh method, both a missing result and a rejection cleared the 89% reading. A queued refresh restored the totals with “Context known after the next reply”. The new window test (`thread-usage.spec.ts:149–175`) checks the same thread going from 10% to no line to 21% after the next reply.
- **I1-2 · Closed · 5.** `session-usage.ts:59–68` checks all four token sums and recorded cost. `pi-rpc-driver.ts:634–642` withholds inconsistent results. The new driver test passed with the five-token append between reads and 25 tokens on recovery. I independently varied each token kind and cost. Every mismatch was rejected and a rounding difference was accepted. I reviewed `all.mjs` and the builder’s reported 12,518 matches without opening saved threads.
- **I1-3 · Closed · 1, 2.** `thread-usage.ts:21–23` waits for a positive reply count and `thread-usage-line.tsx:33–37` hides the entire control until then. My component render with zero replies was empty. The new unit test passed and included the earlier 100 tool tokens in the first 150-token total.

Criteria 1, 4, 5 and 6 now pass. The previous judgments on 2, 3, 7 and 8 stand. For criterion 9, the builder recorded passing upgrade, driver, unit and three usage window tests. The full core run had 86 passes, 9 prior skips and one timeout at `provider-settings.spec.ts:674`. That case passed all five isolated reruns. I used the builder’s window results and ran the two new driver and formatter tests privately.

No new findings.

Verdict: PASS

## Decision-model check 2 (implementation)

State: `usage_per_thread_check_2.json` (criteria 1 to 9; 10 and 11 follow the commit). Model `liquid/d1-ultra-20261015`, call `gen-dec-1798387539-OLtZEkGRoRYxVDjyQTiQ`, cost $0.00017.
Criteria not met 0.09, scope breached 0.06, scope missing 0.15. No flag. Next: commit, build, install on both machines.

## Deployment Verification Audit Round 1

Sudhir should see usage on existing threads on both machines, keep the same threads and Mac signature, and have pi exit safely when the app disappears. I checked the installed Mac files, GitHub run, Windows scripts and replies, three pictures and release records. I used the recorded process checks without starting either app or using the relay.

### Criteria

- **8 · Met.** The installed Mac check reports all three processes gone in 2.7 seconds after a kill and within 3 seconds on normal quit. On Windows, `winvanish.mjs:37–52` closed the installed backend’s input with a thread open. `out.alpi17983878624622` shows exit 0 after 2,534 ms and the count for that private WSL folder falling from one to zero. The normal Windows close was before installation, as recorded. The renewal and duplicate quit tests from implementation still apply.
- **10 · Met.** Local `main`, `origin/main` and run `52134902920` agree on `3859c26`. Both compatibility jobs and Windows AMD64 succeeded. The Mac job was queued when checked. The local Mac build and installed app share the “Alamelu Pi Local Code Signing” identity, hardened runtime and backend hash. The installed and retained Mac apps passed strict signature verification. The Windows installer hash matches `install2.sh:16`, installation returned 0 and the full installed backend hash matches the Mac. Both old apps were kept.
- **10 · Threads and display.** Before and after counts, list marks and three file marks agree on each machine. I also checked the current Mac marks. The Mac picture gives 4,551,529 total tokens and 22% context. Windows accessibility output supplies the line cropped from the picture. Its four counts sum to 108,595, matching the file check. The recorded $0.00255 fits “less than $0.01”. The six Windows threads remained idle and the saved draft length stayed at eight.
- **11 · Records ready for the planned commit.** The signing correction agrees with the separate packaging and signing commands. I verified card `mem_4ae3feb15cad`, all 32 Mac kit entries against the manifest and repository, and the matching transfer manifest. Both Windows and WSL reported zero differences. WSL passed the stock adapter baseline. The guide is readable and gives steps and expected results. The feature commit also contains two records of the separately approved Windows default model change, which explain the retired xAI warning. The documentation commit and push remain pending as stated in the brief.

### Findings

**D1-1 · low · 11 — The guide overstates what the two token counts tell you.** `provider_login_guide.html:61–62,69` says the total is much larger and a new thread is cheaper and usually sharper. The test at `thread-usage.spec.ts:159` shows 10k for both. Starting over may cost the same on a flat plan, and the percentage tells Sudhir nothing about answer quality. Use “Context shows how much room the model is using now. The total counts all tokens used since the thread began. It can be much higher.” Start the check with “Open a thread that has a reply.”

**D1-2 · low · 8, 11 — The crash note promises a short wait every time.** `provider_login_guide.html:88` says “within a few seconds”. That matches the two checks, but the same shutdown path allows 18 seconds to finish saving (`rpc-desktop-driver.ts:38–40,193–206`). Say “Pi usually stops in a few seconds. It can take longer if it’s saving a renewed login.”

**D1-3 · low · 11 — The upgrade note gives only one diagnosis for a missing line.** `REBUILD-PROTECTION.md:254–256` and the version card say pi must be counting something new. A missing answer or unreadable thread file also hides the line (`pi-rpc-driver.ts:634–644`, `session-usage.test.mjs:91–96`). To avoid sending the next check down the wrong path, say “If the line disappears after an upgrade, check whether pi’s totals still match the rows.”

Verdict: PASS

## Deployment Verification Response Round 1

Builder: Claude Opus 5.6. All three accepted and fixed, wording only, so no further round is needed.

- **D1-1 Accepted.** The guide says what the two counts are and no longer promises that a new thread is cheaper or sharper; the first step says "a thread that has a reply".
- **D1-2 Accepted.** The crash note says "usually in a few seconds" and that saving a renewed login can take longer.
- **D1-3 Accepted.** `REBUILD-PROTECTION.md` and the memory card say to check first whether pi's totals still match the rows. The three kits were synced again.

The lifecycle ends here: Astra's session is closed, the second commit holds the records.
