# Two small old faults: implementation

Criteria and plan: `two_small_faults_criteria.md` (agreed by builder and critic, approved in advance by Sudhir). Built 28 Dec 2026, evening, on top of `5412039`.

## What was built

- `pi-rpc-driver.ts`: `openSession` keeps the opening that is under way per thread and gives it to everyone who asks meanwhile; it is forgotten when it ends, well or badly. The rest of the old `openSession` is now `startSession`, unchanged.
- `app-store.ts`, `openThread` (taken out of `ensureSessionReady`): the store, too, has one opening per thread, from reading the transcript to the subscription; whoever asks meanwhile gets the same one. Its threads are in the state as `openingSessions` until it ends, well or badly. A selected thread that isn't open yet is entered there before it shows.
- `App.tsx`, `composer-panel.tsx`: Send and Enter are held in such a thread, with the switch presets already used (`applyingPreset`, now `sendingHeld`). At the start of the window a state that came meanwhile is no longer replaced by the older first one.
- `app-store-composer.ts`, `runTypedChange` (in place of `dropSavedCommand`): both typed commands go through it. The saved copy goes when the command is sent. If pi refuses, the whole command, as he typed it, is saved again unless there is newer text, and the window puts it back into an empty box. The reason goes to that thread
  (`withError` with its thread).

Different from the first plan: see the notes in the plan.

## Before the fix (today's code, new tests)

| Test | Result |
| --- | --- |
| Driver: three requests for one thread at once | failed: three pi copies |
| Window: the thread clicked again while it is being opened, a message sent at once | failed: "Hello" never arrives, the thread is resumed twice |
| Window: `/model cursor:nothing-1` with only "/model" saved | failed: "/model" comes back |

## Verification Round 1

| Criterion | Evidence |
| --- | --- |
| 1 One pi per thread | Driver test: three requests at once start one pi and get the same thread; if it fails, all three hear "pi did not start", and the next try starts one more. Window test, real pi that takes two seconds to open: the thread is asked for twice more; "Hello" is typed and Enter pressed while pi is still opening it: it stays in the box and Send is off. When Send is on, it goes out: one pi for that thread, one request at the server, one "Hello" on the screen, the box empty |
| 2 Refused command | Window test: refused at once with only "/model" saved, and refused after 1.5 s with the emptied box saved: both times the whole command is in the box and the red line with pi's reason stays. "My question" typed meanwhile stays, in the box and saved, also when the same words had been saved before the command. Sent with a space in front and left for another thread: no text and no red line there; back in the first one the command is in the box, space included |

Once on the final code (28 Dec, 18:54 to 19:00):

| Check | Result |
| --- | --- |
| Core window tests, whole set in three parts | 98 passed, 9 skipped, 0 failed |
| Driver tests | 95 passed |
| Unit tests | 99 passed |
| `pnpm run check:tauri` | exit 0, Rust 8 passed |
| `pnpm run typecheck` | clean |

Backend of this build: `f30c7a70dcf7…`.

## Installation (28 Dec 2026)

Commit `9201146` on `main`, pushed 18:59.

| | Mac, 19:00 | Windows + WSL, 19:15 to 19:19 |
| --- | --- | --- |
| Installed from | local build of the commit, then `sign-tauri-candidate.mjs` | GitHub run `52305099206`, installer sha256 `af21e5cc...a0ec3b195`, checked on the laptop before running; exit 0 |
| Backend `main.cjs` | `f30c7a70dcf76b17...1e6eba876`, same as the tested build | the same `f30c7a70dcf76b17...1e6eba876` |
| Signature | valid, checked with `codesign --verify --deep --strict` | not signed, as before |
| Thread list before and after | 274, 5 archived, 12 folders, list mark `c9490c2b8f1b`: same | 6, 0 archived, 4 folders, list mark `48f30aa396ea`: same; thread files and window state unchanged by the installer |
| Login, settings and model files, before and after | `22396f495357`, `46bd4b7409c0`, `3ffed7b94fd4`: same | `3914362e052a`, `aa2a18773830`, `9b0e5a9a0244`: same |
| Old app kept | `/Applications/Alamelu Pi Tauri.app.before-two-faults-20261228` | `Alamelu Pi Maintenance\app-before-two-faults-20261228` |
| The new app opened on a thread he already had | thread, model line and usage line there, Send on, one pi process | thread, "Meta · Meta Muse Spark 1.3 Contributor high", usage line, Send there; closed within 3 s, no pi left |

The app was closed before, was opened in the background for the look, and was closed normally; all its processes ended. Nothing was typed or sent.

**The laptop** had just finished its own Windows update (installed 19:10, build 28120.3816, no restart planned; Sudhir: "No, windows will not restart. You can proceed."). Looked at first, only reading: app closed, same threads and logins as this afternoon, pi 1.9.0, 481 GB free. Every command had its own hard limit; the relay, its window, Windows and Linux were not
touched. The installer, the picture and the kit file are out of the bucket again; my temporary files are in WSL's trash (`alpi-temp-20261228-two-faults`).

**Records:** `REBUILD-PROTECTION.md`, the global memory card on Alamelu Pi's versions replaced (`mem_32269c60dce5`), maintenance kits on the Mac, in WSL and on Windows: 32 files each, equal to the manifest; adapter check from the WSL copy: PASS, stock 0.5.3.
