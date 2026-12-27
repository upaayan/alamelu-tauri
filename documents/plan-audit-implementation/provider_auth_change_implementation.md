# Provider authentication and the Windows pi upgrade: implementation

Builder: Claude (Opus 5.6), 27 Dec 2026. Criteria: `provider_auth_change_criteria.md`. Plan: `provider_auth_change_plan.md` (PASS in
round 4, decision-model check 1 clean).

## What was built (plan section in brackets)

- **One helper [A].** `apps/desktop/electron/pi-auth-helper.ts` holds a small program that runs under pi's own Node, on the Mac or
  inside WSL, loads the user's extensions, does one job (list, sign in, log out, test) and ends. The key travels only over its
  stdin. `external-pi-auth-bridge.ts` starts it and passes pi's questions to the app's dialog; the in-process loader, the WSL
  read-only probe and the pre-ModelRuntime route are gone. For WSL the program travels as base64, so no quote or backslash has to
  survive `wsl.exe`.
- **Connect, Change Auth, Test, Log out [B].** `settings-utils.tsx`, `settings-providers-section.tsx`, `provider-login-dialog.tsx`,
  `ProviderLoginController` in `main.ts`. The separate key dialog and `setProviderApiKey` are gone. The dialog says "Cancelling…"
  until pi has answered.
- **Honest status [C].** `testProvider` in the helper and the supervisor; six fixed reasons; the result is tied to a salted mark of
  the login.
- **Running threads [D] and no silent model change [E].** `PiRpcDriver.applyLoginChange`, `configForReplacement`,
  `checkedAgainstFile`; `SessionConfig.modelUnavailable`; the existing notice in `model-onboarding.ts`; drafts kept in
  `app-store-composer.ts`.
- **Closing pi safely [F].** `RpcClient.close()` waits for pi to end (kill after 16 s, no early kill of `wsl.exe` on Windows);
  driver 18 s; `lib.rs` 20 s.

Decisions made while building, all inside the plan:

- The status code of the provider decides the reason before the words after it.
- The mark of a login without a saved entry is taken from the provider's own part of `models.json`.
- Compacting a thread, or changing its thinking level, is refused while its own model is unavailable, because pi would do both
  with the other model.
- A picker choice keeps a written message; a typed `/model` is still used up.
- The provider list has a limit of 60 s. If it cannot be read after a login change the app says so and keeps the old list.
- Test uses a provider's own `auto` model where it has one, and waits 120 s instead of 60 s. Reason: the first real press on Cursor
  picked `claude-fable-5@300k` (none of Cursor's models has a price, so the pick by price was arbitrary) and gave up after 60 s although the login was good.
- Quitting never takes less than the 2.5 s it took before. The first build quit in 0.2 s and lost what the app saves just after a
  thread closes; two restart tests showed it.
- `assertExistingLabSessionId` accepts a missing sessions folder. pi 1.9.0 creates that folder only with the first saved thread,
  and three existing tests failed on it, also on the code from before this work. Both of Sudhir's machines have the folder.

## Verification Round 1 (27 Dec 2026, this Mac, pi 1.9.0; and the Windows laptop's WSL)

Final code, unless a line says otherwise.

| Check | Command | Result |
| --- | --- | --- |
| Types, renderer, backend, upgrade gate, Rust | `pnpm run check:tauri` | exit 0; gate passed; `8 passed; 0 failed` (Rust). Run before the `auto` line; the gate was run again after it: passed |
| Unit tests | `node --test apps/desktop/tests/unit/*.test.mjs` without `tauri-functional-smoke` and the next line's file | tests 66, pass 66, fail 0 |
| Helper against the installed pi | `node --test apps/desktop/tests/unit/external-pi-auth-bridge.test.mjs` | tests 13, pass 13, fail 0 |
| Thread driver, with the installed pi | `node --test test/*.test.mjs` in `packages/pi-rpc-driver` | tests 86, pass 86, fail 0 |
| Core window tests, in three parts at once | `test:e2e:runner -- apps/desktop/tests/core --shard=n/3` | 33 + 24 + 25 passed, 9 skipped (as before), 1 failed: `new-thread-composer.spec.ts:205` |
| That one test | the same file `:205 --repeat-each=2`, after the correction below | 2 passed |
| Quit during a renewal, built backend | `quit.mjs` (scratch) | `quit took 3973 ms; saved login is the new one`; tokens in the app's messages: false; in 9 other files: 0 |

Tests changed because of something other than this work:

- `model-scope-toggle.spec.ts`: `gpt-4-turbo` is no longer in pi 1.9.0's catalogue; now `gpt-4.1-mini`.
- `new-thread-composer.spec.ts:205` sends to OpenAI's real server with a made-up key and passed only if it looked before the refusal
  arrived; that refusal is now accepted either way, any other error still fails.

Comparison with the code from before this work (`git clone` of `3bda6cf`, same machine): `reopen-state`, `persistence:50` and
`unread-state:53` failed there too (missing sessions folder, above); `navigation:15` and `sidebar-ordering:101` failed only on the
first build (quit time, above). All five pass now.

Real checks:

- **Mac, one press of Test each, through the built backend with his own logins:** `xai-i2o` (subscription): working, `grok-4.6`,
  1.9 s. `cursor` (key): first press, before the correction above: no answer in time after 60 s with `claude-fable-5@300k`; after
  it: working, `auto`, 19 s. After each run: `settings.json` and `models.json` unchanged, logins that changed: none, pi thread files
  12533 before and after.
- **Mac, what Test would use for each of his logins** (listed, nothing sent): small models everywhere; none for `_xai2` and
  `_xai2_hermes`, which have no provider.
- **Windows, staged pi 1.9.0, adapter 0.5.3, Node 24.24.0, private agent folder with `!command` entries:** Cursor `auto`: tool turn
  `read` → `PEACOCK-27`; compaction succeeded, summary 1351 characters, no tool text in it; after it the thread still knew the
  word. Live login, settings and model files unchanged (hash before and after).
- **Windows, default model:** pi opened `meta/muse-spark-1.3-contributor` and Meta answered `404 model_not_found`. Meta's own list for
  that key (`GET /v1/models`, 200) has `muse-spark-1.3`, `-1.2`, `-1.1` and no contributor model. So the model is gone at Meta, not
  broken by pi, and criterion 8's "one short reply from the default model" cannot be met until Sudhir picks another default.
  Nothing was sent to another Meta model, because he has not approved that. **Open: his choice.**

## After Implementation Audit Round 1 (27 Dec 2026)

- **One rule for a thread's own model** (`recordedModels`, `checkedAgainstFile`): the last answer's model; the model chosen before it
  counts only when pi reports a virtual model (`model.api` is `pi-virtual`).
- **A refused or expired login never shows the provider's text** (`user-facing-errors.ts`): fixed sentence, no detail.
- **Per-repository models:** a first Connect adds to the repository's own list; Test changes only the test field on screen.
- **A picker choice clears only a typed `/model`.** Any other text stays, also when it starts with `/`.
- The failed sign-in window is headed "<provider>: sign-in failed".
- With no prices to compare, Test takes the first of the provider's models.

## Verification Round 2 (27 Dec 2026, this Mac)

| Check | Result |
| --- | --- |
| Type check; backend build with the upgrade gate | exit 0; exit 0 |
| Unit tests (all but `tauri-functional-smoke` and the helper file) | tests 67, pass 67, fail 0 |
| Helper against the installed pi | tests 13, pass 13, fail 0 |
| Thread driver, with the new case "a thread last answered by another model does not slip back to the one chosen before it" | tests 87, pass 87, fail 0 |
| `provider-settings.spec.ts`, with a draft that starts with `/`, and the new case "with per-repository models, Test and a first Connect leave the repository's own choices alone" | 11 passed, 1 skipped (as before) |
| `new-thread-composer.spec.ts` "can start from Others", now against a local server, no-error check restored | 2 of 2 passed |
| Core window tests, whole, in three parts | 34 + 25 + 25 = 84 passed, 9 skipped (as before), 0 failed |

**Sign-ins the app offers on this Mac** (built backend, his own pi folder, listed only, nothing sent):

- `xai2`: saved login `oauth`; subscription sign-in offered: yes; key: no
- `xai-i2o`: saved login `oauth`; subscription sign-in offered: yes; key: no
- `cursor`: saved login in the auth file; subscription sign-in: no; key offered: yes

`settings.json` and `models.json` unchanged, logins that changed: none, pi thread files 12536 before and after.

## After Implementation Audit Round 2 (27 Dec 2026)

- 403 answers also lose the provider's text: one fixed sentence for used-up credit or a limit, one for refused access.
- A status code counts only where providers and pi put it (at the start, in brackets, after "HTTP" or "status", in a `code` field).

## Verification Round 3 (27 Dec 2026, this Mac)

| Check | Result |
| --- | --- |
| Type check | exit 0 |
| Unit tests, with your 403 cases, the 401-seconds case and a credit case | tests 68, pass 68, fail 0 |
| Core window tests, whole, on this final code | 33 + 25 + 25 = 83 passed, 9 skipped (as before), 1 failed: `mentions-diff.spec.ts:14` |
| That test, repeated 6 times on this code and 6 times on the code from before this work | 6 passed; 6 passed |

That failure is a race in the test, in code this work does not touch: `use-mention-menu.tsx:94` puts the cursor behind an inserted
mention one frame later, and the test had already selected all the text. The same test passed in both earlier full runs. The test now
waits for that frame: the whole file, 4 times: 8 passed (35.7s).

## Verification Round 4 (27 Dec 2026): what was missing from the record

**Sign-ins offered by the staged pi 1.9.0 on the Windows laptop** (his two extension files, the 0.5.3 adapter, made-up logins, nothing
sent): `xai2` sign-in yes; `xai-i2o` sign-in yes; `cursor` key yes; diagnostics `[]`; live login, settings and model files unchanged.
Listed again through the installed app after the switch.

**The unit test that uses his own logins through pi** (`tauri-functional-smoke.test.mjs`, one small message to Cursor `auto`): tests 2,
pass 2, fail 0. So every unit test file has run on the final code: 68 + 13 + 2, all passed.

**Which check proves which criterion**

| Criterion | Evidence |
| --- | --- |
| 1 One main button | Window test "every provider has the same buttons, and Change Auth swaps a login without logging out": subscription only, key only, both, extension |
| 2 Direct swap | The same test (key to key, cancel keeps the old one) and the helper test "swaps a key for a subscription and back, asking which one, with no log-out in between"; "a cancelled or refused sign-in keeps the old login" |
| 3 xai2, xai-i2o, Cursor | Mac: Verification Round 2, through the built app. Windows: above |
| 4 Honest status | Helper tests for a good key (200), a bad key (401), an over-limit key (429) and a busy provider (503), one message each; window test "Test sends one message only when pressed, and a changed login is not tested again until it is"; real: `xai-i2o` and `cursor`, Verification Round 1 |
| 5 Running threads | Driver tests: nothing sent yet; used, also with a newly connected provider; in the middle of a reply |
| 6 No silent change | Driver tests for a log-out in the app, outside the app, and a thread last answered by another model; window test "logging out a thread's provider keeps its model and the written message, and sends nothing" |
| 7 pi unharmed | Helper tests compare the other login, `settings.json` and the sessions folder after every job; "closing a thread waits until pi has saved a subscription it is renewing"; the quit test with the built backend; refused logins never show the provider's text |
| 8 Windows | Verification Round 1: versions, Cursor tool turn, Cursor compaction, unchanged files. **One part is open and is Sudhir's choice:** his default model there no longer exists at Meta, so the one short reply is made with the default he picks |
| 9 Existing tests | Gate, 83 Rust-free unit and helper tests, 87 driver tests, 8 Rust tests, core window tests: Verification Rounds 1 to 4 |

Criteria 10, 11 and 12 follow with the installation and have their own audit.

## Installation (27 Dec 2026)

**One commit, both machines:** `1061091` on `main`, pushed. GitHub "Native builds" run `52119293175` on that commit: both compatibility jobs
(Windows, macOS), the Windows AMD64 build and the macOS Apple Silicon build all succeeded.

| | Mac | Windows + WSL |
| --- | --- | --- |
| Installed from | local build of the commit | the run's installer, sha256 `2a9a359e...0a751`, checked on the laptop before running; exit 0 |
| Backend `main.cjs` | `f94311eb39545f98...bbd1c3` | the same `f94311eb39545f98...bbd1c3` |
| Signature | valid, "Alamelu Pi Local Code Signing", hardened runtime | not signed, as before |
| pi and adapter | 1.9.0 (Homebrew), stock 0.5.3 | 1.9.0 with its own Node 24, stock 0.5.3 (checker with `--baseline`: PASS); the toolchain's Node is still v22.23.1 |
| Logins, settings, models | marks unchanged: `a7583f2a9bd4`, `46bd4b7409c0`, `3ffed7b94fd4` | 27 files marked before the switch (logins, settings, models, every thread): all unchanged after it |
| Threads | 274, 5 archived, 12 folders, list mark `c9490c2b8f1b`, before and after | thread files and window state unchanged by the installer |
| Old app kept | `/Applications/Alamelu Pi Tauri.app.before-provider-auth-20261227` | `Alamelu Pi Maintenance\app-before-provider-auth-20261227` |

**Tried on the installed Mac app, each step of the guide:** the Providers list; Test on "xAI SuperGrok i2o" (working, 19:30) and on Cursor
(working, 19:31); Change Auth on Cursor, then Cancel (login file unchanged, result kept). With a private folder and a made-up provider: a
thread open, Change Auth, and its next message used the new login; after a log-out the thread said its model isn't available, kept the
draft and could not send.

**Through the installed Windows backend, with his real pi folder:**

- Sign-ins offered: `xai2` subscription, `xai-i2o` subscription, `cursor` key. 49 providers, 753 models, no error.
- Test on Cursor: working, model `auto`, 28 s.
- Test on `xai-i2o`: "login rejected". pi itself says the same there: `invalid_grant: Invalid or unknown refresh token`, also for `xai`. The
  xAI logins in WSL were last renewed in August. That is the honest answer, and Sudhir signs in there once with Change Auth.
- Logins, settings and models unchanged after both.

**Records:** `REBUILD-PROTECTION.md`, `PI-UPGRADE-WINDOWS.md` and `AGENTS.md` updated; the repo-memory card on Pi versions replaced (new:
`mem_cc250f51e351`, global like the old one); the Mac maintenance kit synced (2 of 32 files changed, its protection test: 8 tests, OK).
The guide is `documents/provider_login_guide.html`.

**The Windows window (27 Dec, 19:47 to 20:18):** the installed app opened at 19:47:06, window title "Alamelu Pi", still open and responding
at 20:18. The list the app wrote itself after opening holds the same 6 threads, 0 archived, 4 folders, list mark `48f30aa396ea` before and
after; only "last opened" and worktree times changed in it. The other 26 of the 27 files marked before the switch (logins, settings, models,
every thread) are still identical. My own check script hung for 30 minutes because the command that starts the app waited for the app to
end; the laptop answered again at 20:17. The app itself was fine throughout, and I left it open.

- Test on `xai2` through the installed backend: "login rejected", like `xai` and `xai-i2o`. Login file unchanged. So all three xAI logins in
  WSL need one Change Auth, as the guide says.
- Kit copies in WSL and on Windows synced: 32 files each, all equal to the manifest. The adapter check from the WSL copy: PASS, stock 0.5.3.
- My staging folder and temporary files on the laptop are in WSL's trash (`alpi-temp-20261227`); no relay objects of mine are left.

**Still open, Sudhir's choice (criterion 8):** the Windows default model. `meta/muse-spark-1.3-contributor` no longer exists at Meta, so the one
short reply follows with the model he picks.

## The Windows default model (27 Dec 2026, about 21:02)

Sudhir chose `xai-i2o/grok-4.6` and signed in to `xai`, `xai2` and `xai-i2o` on the laptop himself. After three review rounds of the script (Astra PASS) it
ran once:

```
PASS: default is now xai-i2o/grok-4.6, every other setting as before
PASS : one reply with no model named. exit 0 | provider xai-i2o | model grok-4.6 | ended stop | text True
```

The old settings are in `~/.pi/agent/settings.json.before-default-20261227`. With this every part of criterion 8 is met, and nothing of this round is open.
