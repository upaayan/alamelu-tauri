# Usage, cost and context per thread, and the leftover pi: implementation

Plan: `usage_per_thread_plan.md` (Astra PASS, round 2). Built 27 Dec 2026 on top of `87270cd`.

## What was built

- `packages/pi-rpc-driver/src/session-usage.ts` (new): pi's totals and context from `get_session_stats`; the rows from the thread's file by pi's own
  split. `getSessionUsage` in `pi-rpc-driver.ts`; passed through `desktop-driver.ts` and `rpc-desktop-driver.ts`. Types in `packages/session-driver`.
- `apps/desktop/electron/app-store.ts`: `refreshSessionUsage` beside the refresh of a thread's commands, and after each finished message and compaction; one at a
  time per thread. State `sessionUsageBySession`, in memory only.
- `apps/desktop/src/thread-usage.ts` (wording and cost rule), `thread-usage-line.tsx` (line and details), `flat-plan-providers.json` (his flat plans), the line in
  `composer-panel.tsx`, styles.
- `apps/desktop/electron/tauri-backend-transport.ts`: the backend quits once when it is asked to or when its input closes.

Small differences from the plan: the line waits until the provider list is loaded, otherwise a subscription would show an amount for a moment. An amount
under one cent reads "less than $0.01".

## Verification Round 1 (27 Dec 2026, this Mac, pi 1.9.0)

| Check | Result |
| --- | --- |
| `pnpm run check:tauri`: upgrade gate, type checks, renderer and backend build, Rust | exit 0; gate 20 passed + 8 protection tests OK; Rust 8 passed |
| Thread driver tests, with `session-usage.test.mjs` (3) and the reopen case with different windows | 90 passed, 0 failed |
| Unit tests, with `thread-usage.test.mjs` (4) and two new backend cases | 87 passed, 0 failed |
| `tauri-functional-smoke` (real, one small message to Cursor `auto`) | 2 passed |
| Core window tests, whole, in four parts at once, with `thread-usage.spec.ts` (2) | 85 passed, 9 skipped (as before), 1 failed: `provider-settings.spec.ts:106` |
| That test, repeated 6 times on its own | 6 passed |
| `pnpm run package:tauri` | exit 0 (corrected 27 Dec, 21:37: this app was not signed yet; `sign-tauri-candidate.mjs` does that at the installation) |

The one failure waited 5 s for pi's own answer to the sign-in window while the four parts and the unit tests ran at once; this work does not touch that path.

**The new backend tests against the app installed before this work** (`1061091`): the first case times out (backend stays), the second ends too early (a
second quit cuts pi's saving short). Both pass now. So they catch the fault.

**Real app, a private folder, one made-up saved thread open** (`appkill.mjs`, follows the process family):

| | Running before | After |
| --- | --- | --- |
| Installed app, killed (SIGKILL) | app, backend, pi | **backend and pi left running** |
| New app, killed (SIGKILL) | app, backend, pi | all ended after 2.6 s |
| New app, quit normally | app, backend, pi | all ended after 2.8 s |

**His own threads, real, reading only** (`real5.mjs`): five copies in a private folder, opened by pi 1.9.0 with an agent folder that holds no login. The first line
of each copy names the private folder instead of his project folder, because pi reopens a thread only there.

```
EQUAL longest: 130,679,433 tokens, openai-codex/gpt-5.5 645 replies | opened in 179 ms, usage read in 20 ms | asked pi: get_state,get_session_stats
EQUAL several models: 56,316,897 tokens, deepseek/deepseek-v4-flash 1 replies; openai-codex/gpt-5.5 273 replies | opened in 171 ms, usage read in 9 ms
EQUAL cursor: 34,844 tokens, cursor/grok-4.6:fast 12 replies | opened in 149 ms, usage read in 1 ms
EQUAL zai: 24,595 tokens, zai/glm-5.2 2 replies | opened in 145 ms, usage read in 0 ms
EQUAL subscription: 6,901,953 tokens, xai-i2o/grok-4.6 12 replies | opened in 155 ms, usage read in 7 ms
5 of 5 equal | copied threads and agent folder unchanged: true true
his own sessions folder unchanged: true
```

**Which check proves which criterion**

| Criterion | Evidence |
| --- | --- |
| 1 Line, 2 details | Window test "a thread shows its context, tokens and cost, and by model on a click...": `Context 38k / 100k (38%) · 86k tokens in all · about $0.46 + no price`; four token kinds; three rows, one of them tools and summaries, tool-only step not counted as a reply |
| 3 Honest cost | `thread-usage.test.mjs`: subscription, the three flat plans (with and without a recorded price), priced, under a cent, no price, the mix |
| 4 Honest context | Window test "in the middle of a run a compaction makes the context unknown until the next reply", with the reply held back; driver test for the unavailable model |
| 5 pi's numbers | Driver test with your mixed entries; the five real threads |
| 6 Keeps up, no model call | The first window test: new reply, model change (window 100k to 200k), restart; the local server got one request, the reply. Driver test: only `get_session_stats` |
| 7 Nothing else changes | `real5.mjs`: folders and copies equal before and after |
| 8 No leftover pi | The two backend tests with a login renewal of 3 s; the real app killed and quit |
| 9 Existing tests | The table above |

Criteria 10 and 11 follow with the installation.

## Verification Round 2 (27 Dec 2026, after I1-1 to I1-3)

| Check | Result |
| --- | --- |
| `pnpm run check:tauri` | exit 0; gate and protection tests OK, Rust 8 passed |
| Thread driver tests (one new) | 91 passed, 0 failed |
| Unit tests (one new), real smoke included | 90 passed, 0 failed |
| `thread-usage.spec.ts` (one new) | 3 passed |
| Core window tests, whole, in four parts at once | 86 passed, 9 skipped (as before), 1 failed: `provider-settings.spec.ts:674` |
| That test, repeated 5 times on its own | 5 passed |
| All 12,518 session files under `~/.pi/agent/sessions`, only read (`all.mjs`): rows against pi's totals | 12,518 equal, 0 different, no file changed |

The one failure is another test than in round 1, again a wait of 5 s for pi's own work. Measured from the recordings: the logout takes 0.9 to 1.9 s on its own; in the
failed run opening the window took 9.6 s instead of 1.0 to 1.3 s, so the Mac was about eight times slower with four parts at once. Nothing in the logout waits for the usage.

## Installation (27 Dec 2026, 21:36 to 21:43)

**One commit, both machines:** `3859c26` on `main`, pushed. GitHub "Native builds" run `52134902920` on that commit: both compatibility jobs and the Windows AMD64
build succeeded.

| | Mac | Windows + WSL |
| --- | --- | --- |
| Installed from | local build of the commit, then `sign-tauri-candidate.mjs` | the run's installer, sha256 `2655dd19...7f77199`, checked on the laptop before running; exit 0 |
| Backend `main.cjs` | `0ef42039c5064e18...d2ed0256` | the same `0ef42039c5064e18...d2ed0256` |
| Signature | valid, "Alamelu Pi Local Code Signing", hardened runtime | not signed, as before |
| pi and adapter | not touched: 1.9.0, stock 0.5.3 | not touched: 1.9.0, stock 0.5.3 |
| Threads before and after | 274, 5 archived, 12 folders, list mark `c9490c2b8f1b`: same | 6, 0 archived, 4 folders, list mark `48f30aa396ea`: same; thread files and window state unchanged by the installer |
| Login, settings and model files | `a7583f2a9bd4`, `46bd4b7409c0`, `3ffed7b94fd4`: same | `3914362e052a`, `aa2a18773830`, `9b0e5a9a0244`: same |
| Old app kept | `/Applications/Alamelu Pi Tauri.app.before-usage-20261227` | `Alamelu Pi Maintenance\app-before-usage-20261227` |
| **The line, on a thread he already had, nothing sent** | `Context 233k / 1M (22%) · 4.6M tokens in all · covered by your plan` | `Context 19k / 1M (2%) · 109k tokens in all · less than $0.01` |
| **The details** | 1,104,957 + 40,472 + 3,406,100 + 0 = 4,551,529, the row's total; `google-ai-ultra/gemini-4-neon`, 5 replies | 19,533 + 2,127 + 86,935 + 0 = 108,595, the same as in the thread's file; pi recorded $0.00255 there, one model (`meta/muse-spark-1.3-contributor`) |
| **App gone** (private folder, made-up provider, a thread open) | installed app killed: app, backend and pi all ended after 2.7 s | installed backend, its input closed: ended by itself after 2.5 s; pi in WSL 1 before, 0 after |
| Normal quit | with his thread open: all 3 processes ended within 3 s | window closed normally before the installation: ended within 4 s |

The Windows window that was closed for this was the one I had opened at 19:47; all six threads were idle, and the one unsent draft (8 characters) was saved and is still there. The
new app was opened there again at 21:41 and left open, on the thread instead of on Settings. Pictures: `/private/tmp/alpi-next/usage-mac-installed.png`,
`/private/tmp/alpi-wsl/window2.png` (cut off by the laptop's screen scaling; the line and the details were read through Windows' own accessibility interface).

**Records:** `REBUILD-PROTECTION.md` (new section, the row on the vanished app, last verified release); the guide `documents/provider_login_guide.html` has the part "Usage per
thread", and its note on the xAI logins on Windows is gone because Sudhir has signed in there; the repo-memory card
on Alamelu Pi's versions replaced (new: `mem_fb9fcbd75d92`, global like the old one; `memory_check`: OK); the maintenance kits on the Mac, in WSL and on Windows synced: 32 files each, one
changed (`REBUILD-PROTECTION.md`), all equal to the manifest; the adapter check from the WSL copy: PASS, stock 0.5.3. My temporary files on the laptop are in WSL's trash
(`alpi-temp-20261227-usage`); no relay objects of mine are left.

## Correction (27 Dec 2026, 22:40)

The 12,518 files in Verification Round 2 are the threads of pi on the command line (`~/.pi/agent/sessions`). The app keeps its own threads in
`~/Library/Application Support/Alamelu Pi/sessions`. Checked the same way afterwards: 2,208 files, 2,208 equal, 0 different, no file changed; 76 of them have no reply yet.
"Threads the same" in the installation table is the app's list (number, folders, mark). On the Mac, a thread's file gets one hidden entry whenever pi starts for it: Sudhir's repo-memory
extension for pi (`~/.pi/agent/extensions/repomem.ts`) writes its text then. That is so with every version of the app. WSL doesn't have the extension.
