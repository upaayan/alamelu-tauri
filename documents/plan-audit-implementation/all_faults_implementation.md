# All faults in one go: implementation

Criteria: `all_faults_criteria.md`. Plan with the borders between the parts: `all_faults_plan.md`. List: `documents/all_faults_20261228.html`. Built 28 Dec 2026, evening, on top of `80962a9` (app code `9201146`), by four Opus helpers in one checkout: P (pi, transcript, changes panel), T (threads, store), M (message box), S (shell, Windows, settings, terminal).

## The 51 rows

Shown by: D = driver tests (`packages/pi-rpc-driver/test`), U = unit tests (`apps/desktop/tests/unit`), W = window tests with the real pi (`apps/desktop/tests/core`), R = Rust tests, A = looked at in the packaged Mac app, L = looked at on the laptop, C = read in the code only. Unless marked C, the fault was seen on the old code first. Results: see Verification.

| Row | Fault, in short | Repairs | Shown by |
| --- | --- | --- | --- |
| 1 | pi in the wrong folder on the laptop | 01 | D `rpc-client` "WSL launch starts pi in the folder it was given"; `scripts/test-fix-thread-folders.py`; L |
| 2 | beginning of the next message disappears | 04 | U `message-box`; W `faults-box` 1 |
| 3 | waiting messages lost at Stop, failure, crash | 12 | D `delivery` (7); U `delivery-store`; W `faults-box` 1, `faults-pi` 1 |
| 4 | thread says running for ever after a quit; history lost in the app | 02 | U `thread-store` "after a quit in the middle of two answers"; W `reopen-state` |
| 5 | Enter twice starts two threads | 06 | W `faults-box` 2 |
| 6 | New box loses text, pictures, model | 06, 07 | W `faults-box` 2 |
| 7 | second message refused in the first moments | 08, 09 | D `delivery` (2); U `delivery-store`; W `faults-pi` 1 |
| 8 | Enter twice on a follow-up stops the run | 14 | W `faults-box` 1 |
| 9 | attached files never reach pi | 17 | D `delivery`; real pi 1.9.0; the WSL path: D |
| 10 | the app jumps to another thread | 03 | U `thread-store` "his last click counts" |
| 11 | n/a, km/s, @claude changed; Escape; Shift+Enter | 26 | W `faults-box` 4 |
| 12 | skill or prompt sent while pi writes | 09 | U `message-box` |
| 13 | last words lost at archiving or quitting | 05 | W `faults-box` 1, `faults-threads` 1 |
| 14 | /compact, /name, /reload empty the box | 04 | U `message-box` |
| 15 | model picked just before sending ignored | 15 | U `message-box`; W `faults-box` 3 |
| 16 | picture in another thread's box | 16 | U `composer-helpers`; W `faults-box` 3 |
| 17 | refused message looks sent | 10 | U `message-box`, `thread-store` |
| 18 | follow-up in the last instant never answered | 13 | D `delivery`; real pi (0 of 16 lost) |
| 19 | failed start: empty app, settings reset | 21 | U `thread-store` "a failed start keeps folders" |
| 20 | thread list lost or older | 22, 23 | U `thread-store` "two owners of one thread list", "a save that ends in the middle"; the second start on Windows: L |
| 21 | removing a folder | 19 | U `thread-store`; W `workspace-menu`; A |
| 22 | archived while opening comes back | 18 | U `thread-store` |
| 23 | last thread archived stays open | 18 | U `thread-store` |
| 24 | Open Folder fails without a word | 20 | U `tauri-transport-faults`, `tauri-bridge` |
| 25 | changes panel | 39, 40, 41 | U `thread-rows` (real git); W `faults-pi` 3, 4 |
| 26 | /mcp leaves the thread on Working | 29 | D `delivery` (2); real pi |
| 27 | finished in the background, says running | 03 | U `thread-store` |
| 28 | pi's questions | 30, 31, 32 | D `delivery` (4); U `delivery-store`; W `faults-pi` 2 |
| 29 | links in answers | 34 | W `faults-pi` 3; A |
| 30 | slow start fails for good | 28 | U `tauri-transport-faults`; R; A |
| 31 | sign-in address cut off; open sign-in blocks | 34, 35 | U `tauri-transport-faults`; the missing time limit: C |
| 32 | Skills: Open folder; Extensions empty | 36, 57 | U `settings-pages`, `tauri-transport-faults`; W `faults-shell` 2 |
| 33 | a background failure spoils his action | 11 | U `thread-store`, `tauri-transport-faults` |
| 34 | Windows notification click | 37 | wording U `settings-pages`; click: L or C |
| 35 | one picture too large, none attached | 33 | U `composer-helpers`; R; W `faults-box` 3 |
| 36 | "Stopped" under every thread | 46 | U `thread-rows`; A |
| 37 | own messages lose line breaks | 52 | W `faults-pi` 3 |
| 38 | Light or Dark forgotten | 55 | U `tauri-bridge`; A |
| 39 | stopped tool says running | 46 | U `thread-rows`; W `faults-pi` 3 |
| 40 | red lines under the wrong thread | 42 | U `thread-store`, `message-box` |
| 41 | broken-off answer twice; failure without an error | 45 | D `delivery`; U `thread-rows`; real pi |
| 42 | "RPC Session" | 47 | U `thread-store` |
| 43 | dots, times, order change without a message | 48 | D `delivery`; U `thread-store`; W `sidebar-ordering` |
| 44 | settings: ticks, other folders, silent failures, max | 24, 43, 44, 53 | U `thinking-levels`, `thread-store`; W `faults-shell` 1 |
| 45 | Search chats; Cmd+F | 49, 50 | U `thread-store`; W `faults-threads` 1, `faults-box` 4 |
| 46 | archiving throws him out of the New page | 18 | U `thread-store` |
| 47 | @ list old or of another folder | 51 | U `message-box`; W `faults-box` 4 |
| 48 | terminal | 25, 38, 54, 56 | U `terminal-service`; W `faults-shell` 3 |
| 49 | black console window on Windows | 60 | L |
| 50 | Ctrl keys on the Mac, labels on Windows | 26, 43, 58 | U `settings-pages`; W `faults-box` 4 |
| 51 | command list after a crash, missing folder, /reload, /status in New, another thread's queue | 10, 27, 32, 50, 59 | D `delivery`; U `thread-store`, `delivery-store`; W `new-thread-composer` |

Decided by him: attached files by path (row 9); an archived thread's pi ends when the thread is at rest (P-25: U `thread-store` "archiving ends the pi of a thread at rest"); pi's question stays when he leaves the thread (U `delivery-store`, W `faults-pi` 2); closing the window ends the app, unchanged (W `navigation`, A).

Old tests changed because the rule changed: `reopen-state` (row 4), `sidebar-ordering` (43), `workspace-menu` (21), `new-thread-composer` (51), `composer-controls` and `model-presets` (44: only levels the model has), driver `compaction-queue` V3, V4, V11 (3, 7) and `rpc-client` "rotates and accepts" (writes the file real pi writes).

## Verification

On the final code, after round 3 (28 Dec, 22:04 to 22:11):

| Check | Result |
| --- | --- |
| Driver tests | 124 passed |
| Unit tests | 194 passed (one new for R4-01, all run again after it) |
| `pnpm run check:tauri` (types, gate, build, Rust) | exit 0, Rust 11 passed |
| `scripts/test-fix-thread-folders.py` | 4 passed |
| Core window tests, whole set in three parts | 110 passed, 9 skipped (as before), 0 failed; after R4-01 (a few lines in the store) the three files about settings again: passed |

Before that, on earlier states of the evening: the whole window set four times (92 of 98; 106 of 109; 109 of 110; 110 of 110; 9 skipped each time, as before), and each failure was an old rule or a mistake in a new test, except one: since a repair of round 1 a refused /model came back in front of newer text; this afternoon's rule holds again.

- **The packaged Mac app** on made-up folders and a made-up model (state of 21:35): start, New thread, answer, Remove folder in the app's own dialog, Light kept after a restart, last words and an interrupted answer after quitting in the middle (3 s, no process left), a link in Firefox.
- **pi 1.9.0 itself**, offline or with a made-up model: messages sent in every moment of a run, questions, /compact, retry, files, "max", a damaged and an empty saved file.
- **A copy of the Mac's own data** (274 threads, 285 saved files): all load, none is damaged, the window's data is there after 0.17 s; the last answers for the search are filled in once, in 1.1 s, without starting pi.
- **The laptop, rehearsal** of the thread-folder tool at 21:08: 6 of 6 threads to correct (12, 33, 8, 4, 71 and 16 messages both ways), one file without a thread left alone, nothing written, logins the same.
- **Windows:** GitHub compiled the states of 20:59, 21:21 and 21:50 (nothing in Rust changed after that), ran their Rust tests and packed the installer.

At 21:40 a helper's `pnpm` call with a scratch HOME reinstalled `node_modules`; it was put back from the lock file, Electron from the cached archive (checksum checked). All results above are from after that.
