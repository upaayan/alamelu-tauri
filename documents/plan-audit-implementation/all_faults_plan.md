# All faults in one go: plan

The repairs are Astra's 60 (`all_faults_search/astra-repairs.md`: what changes and where, what could break, the test), with these differences:

| Repair | Instead |
| --- | --- |
| 17 documents | Not refused: the driver adds one line per file to the text for pi, "Attached file: <path>" (WSL: the path as Linux sees it), for prompts, follow-ups and steering alike. The thread shows his text and the file's name. |
| 12, A-15 stop | Unsent messages go back into the box with their pictures (before what is there now, one empty line between), and their rows leave the thread. The same after Stop, failure, a crash, and Stop during /compact. |
| 28 slow start | "Starting..." at once, and it goes on when the backend is ready. |
| 30, 31 questions | Leaving a thread no longer cancels its question. |
| 50 | Without the start-up transcript (A-45, left out on the page). |
| 33 files | The good ones are attached, the refused ones named. |
| 46 "Stopped" | Also: when a saved thread is read, "Stopped" rows with no run under way before them are left out. |
| S-9 | Nothing: close is close. |
| P-25 | Archiving a thread that is at rest closes its pi. One that works, compacts, asks or has something waiting keeps it until it is at rest. |

## Borders between the builders (agreed names)

1. **Busy from Enter (08, 15). Lead P, with M.** The thread is reserved before the first wait on either side: in `submitComposer` (M: before readiness, unarchive or a disk write) and in the driver (P: at the call, not in the queued operation). The driver marks the start as its own (`pendingStart` on the record, not to be confused with a /compact), publishes `status: "running"` without a run id, and only that start may
   change pi (`rotateChildBeforePrompt` and the "already running" guards let its owner through and stay for everyone else). Messages arriving meanwhile are held and go out in order once the prompt is written, also when that prompt was a handled command. Stop marks the start as cancelled at once; it is looked at again after the change of pi: no prompt is written, both texts come back. A refusal or failure unwinds the
   reservation. Send is held while a picked model and level are on their way.
2. **Unsent messages (12).** New event in `packages/session-driver/src/types.ts`: `messagesReturned` `{ sessionRef, timestamp, messages: readonly SessionQueuedMessage[] }`, sent by the driver before the event that ends the run. The store calls `returnMessagesToBox(store, sessionRef, messages)` (in `app-store-composer.ts`): takes out the rows by id, puts text and pictures in that thread's draft. **Lead P for the delivery, M for the box.** Every held or parked entry has one owner until pi has taken it: after the prompt is written, and at a successful settlement, the driver sends what is still waiting, matched by id and mode against what pi reports as taken; on Stop, failure, a crash or a cancelled /compact it returns the rest and the drain already
   scheduled finds nothing. An entry pi refuses comes back by this one way only (no second restore in the catch of `submitComposer`). `returnMessagesToBox` merges by id before its first wait, keeps newer text, sends a draft sync if the thread is on screen, and saves text and pictures for either thread; `handleSessionEvent` waits for it before it goes on with the run's end.
   **Ordinary sends (10, 09):** the row's id goes with `sendUserMessage` for both the box and a new thread's first message; pi's later no (`runFailed.refusedMessage`) puts that message back in its thread's box and takes the row out. "Continue with another model" goes on sending the refused message itself, alone, once, and takes it out of the box again, leaving other text there. A failed list of commands after pi has taken a
   message is never a refusal.
3. **Questions (31).** New event `hostUiRequestClosed` `{ sessionRef, timestamp, requestId }`, sent by the driver when a question ends without his answer (time limit, end of its run, pi gone or changed). The store removes that one, for that thread only. **Lead P for the driver and the dialog, T for the store.** T takes out the cancelling on leaving (`app-store-workspace.ts`, `app-store.ts`), skips busy or asking threads before it clears anything on Refresh, and takes an answered question off only when it is written. P ends its timer on an answer or a change of pi, lets questions through before `agent_start` from a new pi,
   and keeps a half-typed answer when he leaves and comes back.
4. **Which thread.** `submitComposer`, `updateComposerDraft`, the attachment calls and `cancelCurrentRun` get the thread from the window (last argument, optional; without it the selected one). M: all callers (also `use-slash-menu.tsx`), `ipc.ts`, `preload.ts`, composer code; S: `tauri-bridge.ts` and the handlers in `main.ts`; T: passing it on in `app-store.ts`. What is on screen changes only for the thread on screen. `withError` and `withErrorHandling` always get the thread they are about.
5. **Rows** are taken back by id, never "the last one".
6. **One real end of a turn. Lead P.** The reservation, returned messages, closed questions and handled commands never send `runCompleted`. A handled command settles once, only if no turn of its own began; it announces nothing and leaves an offer to continue alone. One notification per real reply; usage totals as now.
7. **Archive (P-25, 18). Lead T.** The archive mark is looked at again after an opening and after an end has been dealt with, questions and waiting messages included; only a thread still archived and wholly at rest is closed, and no subscription is left. Bringing it back before that keeps its pi.
8. **Attachments (16, 17, 33). Lead M.** S: the picker and the drop in Rust return what was accepted and the named errors together. M: the thread is noted before anything is read, Send is off until it ends, well or badly; `tauri-native-attachments.ts` is M's. P: the path line is added only where the text is written to pi, so that a returned or repeated message has it once and the thread keeps his own words.
9. **"Stopped" rows (46). Lead P.** Left out only for display, never in the saved file, and only repeats after a finished turn or after another such row; after a partial answer or a cut-off tool, and whenever unclear, they stay. "Stopped by you" always stays.
10. **Extensions page (57). Lead S, with T.** It lists the sources and commands pi names in its commands, like the skills; nothing is searched for. **@ list (51):** asked afresh at each opening of the menu, without the 30 s store.

## Who builds what

One checkout, four builders at the same time, each with their own files. A small edit in another's file is allowed for the own repair, after a line on the board (`/private/tmp/alpi-fix/board.md`). Nobody commits, stages, or runs `pnpm run build` or `check:tauri` except the chief.

| Builder | Files | Repairs |
| --- | --- | --- |
| P pi | `packages/pi-rpc-driver`, `packages/session-driver`, `app-store-timeline.ts`, `transcript-merge.ts`, `app-store-diff.ts`, `timeline-item.tsx`, `conversation-timeline.tsx`, `message-markdown.tsx`, `diff-*.tsx`, `extension-session-ui.tsx` | 08, 12, 13, 17 (driver part), 29, 30, 31, 32 (driver), 34 (links in answers), 39, 40, 41, 45, 46, 52, 59 |
| T threads | `app-store.ts`, `-workspace`, `-worktree`, `-persistence`, `-session-state`, `-utils`, `rpc-desktop-driver.ts`, `packages/catalogs`, `sidebar.tsx`, `use-workspace-menu.tsx`, `use-thread-search.ts` | 02, 03, 05 (store), 10, 11 (store), 18, 19, 21, 22, 42 (store), 44, 47, 48, 49, 50, P-25 |
| M box | `App.tsx`, `app-store-composer.ts`, `app-store-files.ts`, `desktop-state.ts`, `ipc.ts`, `preload.ts`, `composer-*`, `new-thread-view.tsx`, `use-slash-menu.tsx`, `use-mention-menu.tsx`, `model-selector.tsx`, `tauri-native-attachments.ts`, `user-facing-errors.ts` | 04, 05 (window), 06, 07, 09, 12 (store part), 14, 15, 16, 26, 27, 33, 42 (window), 43 (thread view), 50 (window), 51 |
| S shell | `src-tauri`, `main.ts`, `tauri-*.ts*`, `terminal-*`, `settings-*`, `provider-login-dialog.tsx`, `notification-*`, `external-pi-*`, `pi-auth-helper.ts`, `extensions-view.tsx`, `skills-view.tsx`, and the WSL start in `rpc-client.ts` | 01 with the tool that corrects the laptop's thread files, 11 (native), 20, 23, 24, 25, 28, 32 (supervisor), 34 (sign-in), 35, 36, 37, 38, 43 (settings), 53 to 58, 60 |

Steps: each builder makes the old fault visible (their search script or a test), repairs, shows it gone, and writes tests in the cheapest layer: driver tests in `packages/pi-rpc-driver/test`, unit tests in `apps/desktop/tests/unit`, window tests in `apps/desktop/tests/core/faults-<area>.spec.ts` (few, several rows in one). When a builder is done: typecheck of the own parts, a short list on the board of what the others must know. Then the chief builds, runs everything, has failures repaired by their builder, writes the table, and gives the whole to the critic. Leads for repairs with two builders, who also write the test across the border: T 05, 11, 42, 50; P 08, 12, 31, 32; S 34, 43, 57; M 10, 15, 16, 33. The pass conditions in Astra's list for 17, 30, 33 and 57 are replaced by the ones here; leaving a thread must send no cancellation at all.

## The laptop's thread files (01). Lead S for the tool, the chief for the run

App closed, no pi left. For each thread in the app's list: exactly one file with its id, the folder it should have (resolved in WSL), what the first line notes. Copies first. pi's own count of messages is taken from the original in its noted folder, without a login and without a model. Only a confirmed wrong folder in the first line is changed, the rest compared byte for byte. The corrected copy is started the new way: same file, same id, right folder,
same count. Only then the live files, and the new app right after, the app closed in between. Files that are right stay untouched. Two files for one id, an unclear folder or a different count: stop, touch nothing, tell Sudhir. The old app and the old files are kept together for the way back. Checked once more with the installed version.

Installation otherwise as this afternoon: the Mac, then the laptop.

## Every row of the list, its repairs and builders

| Row | What it does afterwards | Repairs | Builders |
| --- | --- | --- | --- |
| 1 | Start pi in the folder shown. First correct the folder noted in the six old threads (copies kept), or pi would forget them | 01 | S |
| 2 | The answer to a send no longer touches what is in the box | 04 | M |
| 3 | They come back into the box, with their pictures | 12 | M, P |
| 4 | Closing marks a thread as finished; a thread that was never loaded is never saved over | 02 | T |
| 5 | The second Enter does nothing | 06 | M |
| 6 | The box keeps everything until it is sent | 06, 07 | M |
| 7 | The thread counts as busy from your Enter on, so the second message waits its turn | 08, 09 | M, P |
| 8 | Enter in an empty box does nothing; Stop stays on the button | 14 | M |
| 9 | pi gets the file's path, on Windows as Linux sees it | 17 | P |
| 10 | Your last click counts | 03 | T |
| 11 | The list opens only for a slash at the start of a word; Escape closes it; Shift+Enter makes a new line | 26 | M |
| 12 | It waits like any other message; only its own line is ever taken back | 09 | M |
| 13 | The text is saved before either | 05 | M, T |
| 14 | Same care as /model has since today | 04 | M |
| 15 | Send waits until the change is done; same check for both | 15 | M |
| 16 | The picture belongs to the thread it was dropped in, and Send waits for it | 16 | M |
| 17 | It comes back into the box | 10 | T |
| 18 | It goes out as the next message | 13 | P |
| 19 | Threads and settings stay, one red line says why | 21 | T |
| 20 | One app at a time on Windows, one owner of the list, a safe save | 22, 23 | S, T |
| 21 | Remove works on both; the threads come back when you add the folder again; other threads are not touched | 19 | T |
| 22 | Stays archived (Astra's point from this evening) | 18 | T |
| 23 | The empty page shows | 18 | T |
| 24 | It stops and says why | 20 | S |
| 25 | All of these; it is one small file | 39, 40, 41 | P |
| 26 | The thread is finished when the command is | 29 | P |
| 27 | The real state is shown | 03 | T |
| 28 | One cause for most of it: the app waits for a reply pi never sends. Questions also end with their run | 30, 31, 32 | P, S |
| 29 | They open in your browser | 34 | P, S |
| 30 | It says Starting, and carries on when pi is there | 28 | S |
| 31 | Full address; the old sign-in is ended | 34, 35 | P, S |
| 32 | The first works; the page shows what pi names | 36, 57 | S |
| 33 | It stays where it belongs | 11 | S, T |
| 34 | The click opens the thread; Windows wording | 37 | S |
| 35 | The good ones are attached, the others named | 33 | M |
| 36 | Only when something was really stopped; the old ones are hidden | 46 | P |
| 37 | Shown as you wrote them | 52 | P |
| 38 | Remembered | 55 | S |
| 39 | It says interrupted | 46 | P |
| 40 | The line stays with its thread until it is settled | 42 | M, T |
| 41 | Only the good answer; the error is shown | 45 | P |
| 42 | Its name stays | 47 | T |
| 43 | Only messages count | 48 | T |
| 44 | All four | 24, 43, 44, 53 | M, S, T |
| 45 | It says when there are more; words are found after a restart too; Cmd+F starts afresh | 49, 50 | M, T |
| 46 | You stay where you are | 18 | T |
| 47 | Fresh list each time | 51 | M |
| 48 | All of these | 25, 38, 54, 56 | S, T |
| 49 | No console window | 60 | S |
| 50 | Ctrl works as on any Mac; right labels | 26, 43, 58 | M, S |
| 51 | All five | 10, 27, 32, 50, 59 | M, P, S, T |
| decided | Attached files by path; archiving ends a resting pi; pi's question stays; closing the window stays as it is | 17; P-25; 30, 31; none | P, M, S; T; P, T; none |
