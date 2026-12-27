# Usage, cost and context per thread, and the leftover pi: plan

Criteria: `usage_per_thread_criteria.md` (agreed by Sudhir, Astra PASS). Written 27 Dec 2026.

## How it works

1. **The thread driver asks pi and reads pi's file.** New `getSessionUsage(ref)` in `packages/pi-rpc-driver/src/pi-rpc-driver.ts`: sends pi's
   `get_session_stats` to the thread's running pi, takes tokens, cost and context from the answer, and then reads the thread's file for the rows.
   The row rule is pi's own (`getUsageCostBreakdown` in pi 1.9.0): one row per `provider/responseModel ?? model` from assistant messages and `usage`
   entries; tool results, compactions and branch summaries that carry usage go into one row without a model. The rows add what pi's split lacks:
   input, output, cache read, cache write and the number of replies. A reply is counted by pi's own test (`getLastAssistantText`): the message ended
   normally or has text, so steps that only call tools add their tokens but are no reply. Rows without tokens and cost are left out, as in pi. The
   context is left out while the thread's model is marked unavailable, because pi then measures against another model's window. The rule sits alone in a new file `packages/pi-rpc-driver/src/session-usage.ts`. Missing thread, no answer, no readable file, or rows that do
   not add up to pi's totals (pi added something between its answer and the reading of the file): `undefined`, and the window shows no line.
2. **The app refreshes it where it already refreshes a thread's commands.** `refreshSessionCommands` in `apps/desktop/electron/app-store.ts` runs on
   opening a thread (also after a restart), after a finished, failed or stopped run, after a manual compaction, a model change and a login change.
   Beside it a new `refreshSessionUsage` runs, and also on the two events in the middle of a run: `assistantMessageCompleted` and `compactionEnded`.
   It is not waited for, so opening is not held up. One refresh per thread at a time; a request during it leads to one more after it. When it has the
   numbers it puts them in the state (`sessionUsageBySession`, next to `sessionCommandsBySession`, kept in memory only) and publishes. Without an
   answer it removes the old ones, so no figure from before a compaction stays; the next refresh brings new ones. Closing a thread removes them too.
   No new channel between window and backend, and no model call.
3. **The window shows them.** New `apps/desktop/src/thread-usage.ts` (wording and cost rule, pure) and `thread-usage-line.tsx` (the line and the details),
   placed under the model row in `composer-panel.tsx`, muted and small. Before the first reply there is no line, also when a step that only calls
   tools has used tokens already; the first reply shows them all.
   - Line: `Context 76k / 200k (38%) · 1.2M tokens in all · about $0.45`.
   - A click opens the details above it, Escape or a click elsewhere closes them: context in full numbers, the four token kinds, and the table with model,
     replies, tokens and cost, then "Estimates at list price, from pi. Not a bill."
   - After a compaction: `Context known after the next reply`. When pi names no window: the context part is left out.
4. **Cost rule, per row, in this order:**
   1. the provider's login is a subscription (`authSource` is `oauth`), or the provider is in the list of flat plans: "covered by your plan";
   2. pi recorded no cost for the row's tokens: "no price";
   3. otherwise "about $x".
   The row for tools and summaries has no model, so it follows the thread: covered if all model rows are covered, else rule 2 or 3.
   The line adds up only the rows of kind 3 and names the others beside it: `about $0.45 + your plan + no price`. Only covered: `covered by your plan`.
   Only unpriced: `no price`.
   The flat plans are a parameter file, `apps/desktop/src/flat-plan-providers.json`: `cursor`, `opencode-go`, `zai` (his ruling of 27 Dec 2026).
   The label describes the login a provider has now; pi doesn't record which login an old reply used. The details say "with today's login".
5. **No leftover pi.** `apps/desktop/electron/tauri-backend-transport.ts`: when the backend's input closes, which happens when the app is gone, it quits the
   same way as on the "shutdown" message, so threads close and pi gets its 18 s to save a renewing login. One guard makes sure that quitting starts only
   once: a second `app.quit()` during the wait would end the backend at once. Errors from writing to the vanished app are ignored.
   pi itself ends when the backend closes its input. Nothing changes in the Rust code or on a normal quit.

## Files

| File | Change |
| --- | --- |
| `packages/session-driver/src/types.ts` | types `SessionUsage`, `SessionUsageRow` |
| `packages/pi-rpc-driver/src/session-usage.ts` (new), `pi-rpc-driver.ts`, `index.ts` | `getSessionUsage` and the row rule |
| `apps/desktop/electron/desktop-driver.ts`, `rpc-desktop-driver.ts` | pass it through |
| `apps/desktop/electron/app-store.ts`, `session-state-map.ts`, `apps/desktop/src/desktop-state.ts` | refresh, keep in memory, publish |
| `apps/desktop/src/thread-usage.ts`, `thread-usage-line.tsx`, `flat-plan-providers.json` (new), `composer-panel.tsx`, `App.tsx`, `styles/main.css` | the line and the details |
| `apps/desktop/electron/tauri-backend-transport.ts` | quit when the app is gone |

About 300 lines without tests.

## Checks

| Criterion | Check |
| --- | --- |
| 1, 2, 6 | New window test `thread-usage.spec.ts`: his kind of thread as a made-up saved file with two models, a summary with usage and known numbers, opened with a made-up provider and a local model server. The line; the details with a row for each model and one for tools and summaries; a new reply changes the numbers; a model change changes the window size; closing and reopening the app shows the same. Used context is checked apart from the thread's total. The local server counts requests: only the replies |
| 3 | New unit test `thread-usage.test.mjs`: subscription, flat plan, no price, priced, and the mix of C1-2 (a covered reply with a recorded price, shown with the covered label alone, a priced one, an unpriced one). The window test shows one priced and one unpriced row |
| 4 | Window test: a compaction in the middle of a run with the next reply held back: the line says "known after the next reply" at once, and shows numbers after the reply. Driver test: the reopen case of `login-change.test.mjs` with different window sizes gives totals but no context |
| 2, 5 | Driver test with the mixed entries of C1-1 (10 tokens on the model, 5 on tools and summaries, 15 in pi's answer), and with a tool-only message before a text answer: one reply, all tokens. Real, reading only: a script copies five of his saved threads (his longest, one with several models, a Cursor, a Z.ai and a subscription one) to a private folder, opens each with pi 1.9.0 there and compares the rows' sums with `get_session_stats`. Private agent folder without logins; nothing is sent; only totals are printed |
| 6 | Driver test: the list of requests to pi holds only `get_session_stats` for it |
| 7 | The same script lists the private agent folder and the hashes of the copied threads after setting up and again after opening and reading: equal. His own sessions folder is compared too (names, sizes, times). It notes the opening time of the copy of his longest thread with and without the new request |
| 8 | Backend test (`tauri-backend-transport.test.mjs`): input closed without "shutdown", with a thread open: backend and pi end; twice "shutdown" plus closed input: the wait is not cut short. The quit test of the login round (a renewing login), now by closing the input. Then the built Mac app killed (SIGKILL) with a thread open in a private folder: no backend, no pi left |
| 9 | `pnpm run verify:upgrade`, unit tests, driver tests, core window tests in parallel parts, once on the final code |
| 10 | As in the login round: one commit, GitHub build, Mac signature, thread counts, hashes; the old apps are kept. The line is looked at on both machines on a thread that exists already, so nothing is sent. On Windows the installed backend also gets its input closed, and must end |
| 11 | `REBUILD-PROTECTION.md`, the guide's new part, the memory card, the maintenance kits, commit and push |

## Going back

Both machines keep the app from before this round. No stored data changes its form, so the old app opens the same threads.
