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
| `pnpm run package:tauri` | exit 0, signed app |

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
