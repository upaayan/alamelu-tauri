# Provider authentication and the Windows pi upgrade: plan

Builder: Claude (Opus 5.6). Critic: gpt-6.3-astra, xhigh, `codex exec`. Criteria: `provider_auth_change_criteria.md`
(agreed by Sudhir, 27 Dec 2026). Numbers in brackets are its implementation criteria.

## What was measured (27 Dec 2026, pi 1.9.0, made-up keys, fake model server)

- pi reads `auth.json` again on every request, so a running child uses a replaced key at once. It does not refresh its
  list of configured providers: `set_model` to a newly connected provider fails with "Model not found".
- The driver replaces a child only after a finished run (`childNeedsRotation`), so a thread that was only opened keeps the
  old one.
- A child started with `--session-id` for a thread whose provider has no login falls back to another provider, with one
  line on stderr that the app does not read. In one run it chose `google-vertex` from shell variables. The thread file is
  not changed by that fallback.
- `ModelRuntime.login()` replaces a login of the other type directly; a cancelled login leaves the old one.
- `pi auth check` says "ready" for a junk key. `pi -p --mode json` with a one-line prompt reports the real result in the last
  assistant `message_end` (`stopReason`, `errorMessage`); its exit code is 0 even on failure.
- `ModelRuntime.create()` alone does not know `xai2` or `cursor`, and knows `xai-i2o` only as a models.json provider with
  no sign-in. `createAgentSessionServices()` loads the user's extensions and offers all three. Same result on the staged
  Windows copy. `pi auth login xai2` does not work: "Unknown provider".
- The app sends SIGKILL 2 s after SIGTERM. With a 4 s token renewal in progress, the renewed login was lost; with 20 s it
  was kept.
- On Windows the app cannot change a login at all ("Manage authentication from Pi inside WSL").

## Changes

### A. One sign-in helper for both machines [2, 3, 7]

New `electron/pi-auth-helper.ts`: a small ES-module program, held as a string as `WSL_AUTH_PROBE_SOURCE` is today, and its
launcher. It runs under pi's own Node: the absolute path on the first line of pi's `cli.js` when there is one, else `node`.

- Mac: `<node> --input-type=module -e <source> <pi path>`. Windows: the same source through the existing
  `wsl.exe --exec bash -lic 'exec <node> … "$1" "$pi_path"'`.
- It finds pi's package from the pi path, calls `createAgentSessionServices({ cwd, agentDir })` with a neutral working
  folder (Mac: the existing `runtime-metadata` folder; WSL: `~/.cache/alamelu-pi`), then does one job and exits:
  `snapshot`, `login <provider> <oauth|api_key>` or `logout <provider>`.
- It speaks JSON lines behind a fixed marker, so shell start-up text is ignored. pi's prompts, links and device codes go out;
  answers come back on stdin; a cancel line or closed stdin aborts the login. It gets no SIGTERM while it can still be writing:
  it settles `settleCredentialWrites()`, reports and exits by itself. (P1-11)
- Its last line says what happened to `auth.json`: saved, not saved, or cancelled. `CredentialSynchronizationError` means
  saved. The app shows "cancelled" only after that line. (P1-4)
- It never writes `auth.json` itself. A key travels only through stdin, never in arguments, output or errors. Errors leave it
  as fixed texts, never as pi's or the provider's raw text. (P1-2)

`external-pi-auth-bridge.ts` becomes a thin reader of the helper. Its in-process loader, the WSL read-only probe and the
pre-ModelRuntime path go, because the helper replaces all three; both machines will be on pi 1.9.0.

### B. Connect, Change Auth, Log out [1, 2, 3]

- `loginProvider(workspaceId, providerId)` covers both methods. If the provider offers a subscription and a key, the login
  dialog first asks which (its existing `select` step). Key entry becomes a masked prompt in the same dialog, driven by pi's
  own prompts. Each prompt has its own id and carries pi's `secret` type; the field is emptied on every submission, so a key
  cannot appear in, or be sent as, the next answer. (P1-3) The separate key dialog and `setProviderApiKey` are removed, in the
  shared types, preload, Tauri bridge and store alike.
- Provider row: no saved login: **Connect**. Saved login: **Test**, **Change Auth**, **Log out**. A login from an
  environment variable or models.json: **Test**, plus **Connect** when pi offers a method. No method at all: the disabled
  "Set up outside the app", as today.
- When a login was saved, the steps in D run first. If the provider list then cannot be refreshed, the app says "Saved, but the
  list could not be refreshed", not "failed". (P1-4)
- The provider's models are switched on only when it had no saved login before. Change Auth leaves the enabled list alone.
  (P1-10)

### C. Honest status [4]

- New `testProvider(workspaceId, providerId)`: runs in A's helper, through pi's own services with the extensions loaded. After they
  are created it applies `{ retry: { enabled: false, provider: { maxRetries: 0 } } }` with `settingsManager.applyOverrides`, in
  memory only; makes a session with `createAgentSessionFromServices`, `SessionManager.inMemory`, thinking off, no tools, context
  files or skills; binds the extensions as pi's thread mode does, so Cursor gets its session; sends "Reply with OK" once, reads
  the last assistant message and ends. Limit 120 s (Cursor took up to 63 s for a first reply with a good login). **One press sends one message; no setting and no thread is written.**
  Tried on 27 Dec with settings that ask for retries: one request each for 200, 401, 429, 500 and 503, and `settings.json`,
  `auth.json` and `models.json` unchanged, where ordinary pi sent 12. (P1-1, P2-1)
- One model: the default model if it belongs to the provider; else its own `auto` if it has one (Cursor); else the cheapest priced of the provider's own models.json
  entries; else its cheapest priced chat model. Only models that `modelRuntime.getPhysicalModel` returns count, since a virtual
  model can use another provider's login; if there is none, the reason is "model not available on this login". (P3-1)
- The reason is one of a fixed list: login rejected, limit or credit used up, model not available on this login, no answer in
  time, provider unreachable, other error. The raw text is matched in memory and never shown, stored or logged. (P1-2)
- The result is kept in memory with its time and a fingerprint of the whole saved login: a hash the helper makes, salted afresh at
  each app start. The helper first has pi resolve the login (`modelRuntime.getAuth(model)`, which renews an expired
  subscription), then takes the fingerprint, sends, and takes it again; if the two differ the result is dropped. Every saved
  change and every log out clears finished and running tests of that provider, also when the list refresh fails. On each
  refresh a different fingerprint drops the result. pi renewing a subscription can therefore return it to "not tested", which
  is the safe side. (P1-9)
- Texts: "Subscription · saved, not tested", "API key · working, tested 17:40", "API key · not working: <reason>". "Connected"
  goes from the provider rows, the group title, the General count ("Configured providers", since it also counts outside keys; P2-2) and the `/login` and `/logout` menus. (P1-9)

### D. Running sessions [5]

- Driver: `restartIdleSessions()` sets `childNeedsRotation` on every open session. The existing code then replaces the child
  before the next message or model change and never during a run. Called after every saved login, change and log out.
- A thread with nothing sent has no file, so its chosen model and thinking level live only in the old child. After the
  replacement the driver sets both again from its snapshot; if the model is gone, E applies. (P1-5)
- The new provider snapshot is copied to every open workspace, since pi's logins are global; today only one is updated.

### E. No silent model change [6]

- When a child opens or replaces a thread, the driver compares the model from `get_state` with the expected one: the snapshot for
  a thread with no file, else pi's own rule on the current branch (the later of the last `model_change` and the last assistant
  message; an earlier `model_change` counts only when pi reports a virtual model). (P1-7)
- If they differ, the session is marked with the missing model and keeps showing it.
- Log out also marks every open thread that uses that provider, because an environment variable or models.json could keep the
  same model running on another credential. That outside setting is not touched. (P1-6)
- A marked thread cannot send. The existing notice above the message box shows "<provider>/<model> isn't available. Reconnect
  <provider>, or pick another model." with "Open Settings > Providers". The driver refuses too, before pi is called. (P1-8)
- The draft stays through the refusal, the model pick and the login: the store returns the draft it restored, and picking a model
  no longer clears it. (P1-8)
- Picking a model, or a login that brings the model back, clears the mark.

### F. Closing pi safely [7]

- `RpcClient.close()`: end stdin, SIGTERM (Mac), and SIGKILL only after 16 s, one second more than pi's 15 s renewal limit. It
  resolves when the child has exited, and `closeSession` awaits it.
- On quit the driver waits for its children and any running helper to exit, 18 s at most, and never less than the 2.5 s it waited
  before: the app saves a closed thread's messages and its window state in that time. `lib.rs` waits 20 s in place of 5 s for
  the backend. (P1-11; the 2.5 s minimum was put back on 27 Dec, when two restart tests showed what was lost without it)

### G. Windows [8, 10]

1. **Before the switch,** in the staged folder: real checks with a private agent folder whose `auth.json` holds only `!command`
   entries that read the Cursor and Meta keys from the live file at run time. No login is copied and no subscription login is
   used there. One reply from the model that the laptop's own `settings.json` names as default (today `meta` /
   `muse-spark-1.3-contributor`; the reply must report that name); one Cursor reply with a tool call; one Cursor compaction.
2. **Switch,** just before the new app is installed, with the app closed: record hashes of `auth.json`, `settings.json`,
   `models.json` and every thread file; move the staged set to `~/.local/share/alamelu-pi-runtime/1.9.0`; point the first line of
   its `dist/cli.js` at its own Node 24; rename `~/.pi/agent/npm` to `npm.before-pi-1.9.0` and put the 0.5.3 set in its place;
   re-point `sudhir-codex-toolchain/bin/pi`. The toolchain's own Node 22 is not touched. Compare the hashes again before any
   app opens. Then run the provider snapshot through the installed Windows backend itself (Windows Node, `wsl.exe`), which must
   list a method for `xai2`, `xai-i2o` and `cursor`. (P1-13)
3. **Going back:** re-point the link to the old `dist/cli.js` and swap the two `npm` folders back. Both stay on disk.

### H. Finish [9, 10, 11]

Mac: `package:tauri`, sign, install. Windows: the installer that GitHub Actions builds from the pushed commit, sent through the
relay with a checksum. The record names the commit, the Actions run for that commit, and the hash of each installed
`backend/main.cjs` against its own build. The app version is always 0.1.0, so it proves nothing. On the Mac the installed app also
passes the signature check in `sign-tauri-candidate.mjs`. Before each app is closed for its installation, its thread count and version are written down; the reopened app must show the
same count. (P1-14, P2-3) Update the three records, commit only this task's files, push `main`.

Last, a one-page guide for Sudhir, `documents/provider_login_guide.html`: what changed, what to try and what he should see, and
the choices made for him. (Criterion 12, added by him on 27 Dec 2026)

## Checks

| Criterion | Check |
| --- | --- |
| 1, 2 | `provider-settings.spec.ts`: rows and buttons for subscription-only, key-only, both, extension; swap each way; cancel keeps the old login; a key followed by a plain question |
| 2, 3, 7 | `external-pi-auth-bridge.test.mjs` rewritten for the helper (its cases for the removed loaders go), against the installed pi, a made-up `auth.json` and a test extension: snapshot, swap, cancel, saved-but-not-refreshed, other entries byte-identical, key absent from arguments, output and errors, also when the provider echoes it |
| 3 | Snapshot on the Mac, and through the installed Windows backend, lists a method for `xai2`, `xai-i2o` and `cursor` |
| 4 | Supervisor unit test with the fake server: good, bad and over-limit key, exactly one request per press with settings that ask for retries, `settings.json` unchanged, no thread file, reset on every change. Real: one subscription press, one key press |
| 5 | Driver tests with the installed pi and the fake server: opened-only with a model that is not the default, used, and mid-reply threads |
| 6 | UI test through the message box with the fake server: log out, notice shown, nothing sent, draft kept through the pick. Driver test: the silent switch of 27 Dec, and log out while an outside key exists |
| 7 | The 27 Dec closing test through `RpcClient.close()`; quit with a renewal in progress; search of logs and records for the test keys |
| 8 | G1 results with the reported model name, versions, hashes before and after |
| 9 | `pnpm run verify:upgrade` before Rust, unit tests, core UI tests, `cargo test`, once on the final code |
| 10, 11 | Commit, Actions run, backend hashes, signature check, thread count and version of each app before and after, diff of the records, `git log origin/main` |

## Order

F, D, E (driver), then A, B, C (sign-in), tests, Astra's review, G1, then commit and push, then G2 and both installs, then the
deployment check.
