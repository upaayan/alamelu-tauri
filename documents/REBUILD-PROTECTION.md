# Preserve the Alamelu Pi fixes when rebuilding or upgrading

Canonical checklist for Mac and native Windows + WSL. Last verified release: 2026-12-28, both machines from commit `5895a4e`, pi 1.9.0 +
stock pi-cursor-sdk 0.5.3 (no Luna extension, no pi-ai patch). Mac: Homebrew pi. WSL: its own set with its own Node, see
[the runbook](PI-UPGRADE-WINDOWS.md). The app uses external Pi; rebuilding Tauri does not preserve
or repair an npm-installed extension. Keep this document, the maintenance assets,
and the app source fixes in the same Git checkout used by GitHub Actions.

## What must survive

| Overwrite route | Required protection | Check |
| --- | --- | --- |
| Tauri/backend rebuild from older source | Fresh Pi `get_messages` supplies model-switch size; no JSONL archive-size fallback | `pnpm run verify:upgrade` |
| Repeated compactions | Count current message content, not archived history, usage metadata or base64 | 8 preflight and 9 RPC tree/compaction regressions in that gate |
| Losing the composer/driver integration | Await current messages and pass them to the estimator | Integration wiring checks in that gate |
| `brew upgrade pi-coding-agent` (Mac, since 2026-11-07) | Nothing to re-point; reopen Alamelu Pi so it uses the new version's folder | `pi --version`; reopen the app |
| New pi in WSL (since 2026-12-27) | Install it into a new folder `~/.local/share/alamelu-pi-runtime/<version>` with its own Node, then re-point the one link. Never `npm install -g` into the toolchain folder: other tools use that Node | `pi --version`; the sign-ins through the installed backend (runbook) |
| Backend kept alive after the app is gone | It quits when its input closes, once, and lets pi finish saving a login | `tauri-backend-transport.test.mjs`; kill the installed app with a thread open: no backend and no pi left |
| Quitting the app faster | At least 2.5 s: the app saves a closed thread's messages in that time. At most 18 s, so pi can save a login it is renewing; `lib.rs` waits 20 s | `navigation.spec.ts`, `sidebar-ordering.spec.ts`, `login-change.test.mjs` |
| Reinstall of `pi-cursor-sdk` (both run stock 0.5.3: Mac since 2026-11-07, WSL since 2026-12-27) | No Pi tool bridge or escaped tool call during summaries (0.5.x: upstream runs compaction/tree summaries in a tool-less summary agent; earlier: omitted/empty tools mean no bridge) | Stock hash check (`--baseline`), then the runtime gates below. No patch: Sudhir keeps the stock adapter |
| Windows source-only adapter patch (0.3.6 only, until 2026-12-27) | 0.3.6 loads `dist/index.js`; patch all three source AND three compiled files | Manifest loader and all six hashes checked |
| pi in the wrong folder on Windows (repaired 2026-12-28) | `~/.bashrc` in WSL ends in another folder, so pi, the terminal and the model query change to the thread's folder after it (`WSL_PI_LAUNCH`, `ALAMELU_PI_FOLDER`). A new way to start pi in WSL must do the same. pi finds a thread only from the folder its file names: `scripts/fix-thread-folders.py` corrects old files | `rpc-client.test.mjs`, `terminal-service.test.mjs`, `test-fix-thread-folders.py` |
| Counting pi processes | pi calls its process just `pi`; a search for `--mode rpc` finds none in WSL, also when one runs. Count with `ps -eo comm \| grep -cx pi` | seen on the laptop, 2026-12-28 |
| Saved threads, texts and settings | Every file is written beside and then replaced; only a missing file counts as new, an unreadable one is kept and named; one change of a file at a time; at quit all steps run, also after a failed one | `thread-store`, `transcript-store`, `settings-store`, `message-box` tests |
| Two copies of the app on Windows | Two mutexes in `lib.rs`: one app owns the threads; a start during its closing waits for its end. A test start on the laptop ends at once while the app is open | Rust test `only_one_start_at_a_time_is_the_first_and_the_next_waits_for_its_end` (Windows only, on GitHub) |
| Upgrade of xterm | The terminal tells a paste from an answer to the replay by a mark inside xterm 6.0.0 | `terminal-panel.test.mjs` |
| Fresh `pnpm install` on the Mac | Electron (window tests) and node-pty's `spawn-helper` come incomplete: unzip the cached Electron into its `dist` with `path.txt`, `chmod +x` the helper. The app's own build sets the helper itself. Never run pnpm with another HOME: it installs again | `electron-version.test.mjs`, `terminal-service.test.mjs` |
| Installer replacement | Build these fixes from tracked source; preserve external Pi config and platform dependencies | Both-platform release record, installed checks |

The two September failures were real release failures: checking only `pi --version`
missed the Luna extension startup failure; patching only WSL TypeScript missed the
manifest's compiled entry point. Both now have explicit failing checks. The old
1M+ display came from retained JSONL archive length; Pi's active estimate was
about 243k before recovery and 27.7k after it. Never truncate history to fix this.

## Before any Rust build

From the repository root, after `pnpm install --frozen-lockfile`:

```bash
pnpm run verify:upgrade
```

This builds only the two TypeScript driver packages, runs 20 app/RPC/wiring tests,
verifies the retained recovery assets and runs eight negative package-protection
tests. No Rust, Pi installation, credentials or model calls are needed.

Both native GitHub Actions jobs depend on `upgrade-compatibility.yml` succeeding
on their own platform **before Rust setup or compilation**. Every push to `main` runs
both checks. The Windows installer
doesn't wait for the Mac check: GitHub often has no Mac machine free (Sudhir, 28 Dec
2026). Run that workflow alone, on both platforms,
with `gh workflow run upgrade-compatibility.yml` when checking a proposed upgrade.
It also runs on pull requests. The local `build:tauri:backend` command runs the
same gate; `build:tauri`, `check:tauri`, and Tauri's `beforeBuildCommand` reach it.
Do not bypass it by invoking Cargo or the raw backend bundler directly. A wiring
test fails if the normal package/build routes no longer schedule the gate.

This gate verifies app behavior and recovery assets. It does **not** claim to run
Cursor's SDK, installed Pi, real compaction, or the native app in CI. Those are
machine release gates below. Do not replace them with an asset checksum result.

## Adapter after a reinstall: stock, no patch

Both machines run the stock adapter 0.5.3 (Mac since 2026-11-07, WSL since 2026-12-27; Sudhir: "keep the stock Cursor adapter").
After a reinstall of 0.5.3, run the check below and go on with the runtime release gates. **Do not patch it.** Look in
`settings.json` → `packages` for the package pi really loads; an editable checkout alone is not the runtime.

Read-only installed checks, from this repository or the copied maintenance kit:

```bash
# Mac
python3 scripts/check-cursor-compaction.py --package "$HOME/.pi/agent/npm/node_modules/pi-cursor-sdk" --baseline
# WSL (run inside WSL, not native PowerShell)
python3 scripts/check-cursor-compaction.py --package /home/ubuntu/.pi/agent/npm/node_modules/pi-cursor-sdk --baseline
```

A different version, different loader entry, missing file, or hash mismatch fails. For a new adapter version, review whether
upstream still keeps summaries free of tools, test its real manifest-loaded runtime, and add its stock hashes to `manifest.json`.
Historical hashes are not a permanent requirement on legitimate new releases.

## Recovery only: going back to a patched adapter

Everything in this section is for bringing back an earlier patched setup, on Sudhir's word. It is not part of a reinstall or an upgrade.

Durable files are in `maintenance/pi-cursor-sdk/` (not the ignored
`documents/release-evidence/` directory):

- `manifest.json`: reviewed before/after hashes and Pi loader entry for each version.
- `0.1.60/compaction.patch`: Mac's three source changes.
- `0.3.6/compaction.patch`: WSL's three source and three compiled changes.
- `0.3.10/mac-local-fixes.patch`: the Mac's local fixes ported to 0.3.10 — compaction (omitted/empty
  tools → no Pi bridge and inactive native replay), stale-auth recovery, model variants/effort mapping —
  ten source and ten compiled files.
- `0.5.3/mac-local-fixes.patch`: the fixes 0.5.3 still lacks — stale-auth recovery and the unqualified
  context-variant model IDs — eight source and eight compiled files. Compaction isolation and the
  `reasoning_effort` mapping are upstream in 0.5.x and are not patched (owner ruling 2026-10-11).
- Each version's `test/`: two compaction test files and their fixture helper; 0.3.10 and 0.5.3 also keep
  four stale-auth test files and a model-variant test.

Sudhir dropped the Mac's local patches on 2026-11-07 ("not needed; we will remove and test"). With stock 0.5.3, Cursor's models appear only with their
context size (for example `claude-opus-5-5@1m`; 47 unqualified ids such as `claude-opus-5-5` came from the patch);
stale-auth recovery is untested on stock. From 2026-10-11 to 2026-11-07 the Mac ran 0.5.3 with that patch; it loads `dist/index.js`; before
that 0.3.10 (also `dist/index.js`, 2026-09-23 to 2026-10-11) and 0.1.60 (`src/index.ts`). pi-cursor-sdk 0.4.0+ requires Node 24.
WSL ran 0.3.6 with its patch until 2026-12-27 (`dist/index.js`); that
folder is kept as `~/.pi/agent/npm.before-pi-1.9.0`. Do not copy the whole Mac package onto WSL.

The checker deliberately does not auto-patch unknown versions or locally modified files.
For a known unpatched baseline, make a candidate copy and keep the working
runtime/one rollback. Set `candidate` to that copy and `kit` to this repository
or maintenance-kit root. Choose **the candidate's** version, then:

```bash
python3 "$kit/scripts/check-cursor-compaction.py" --package "$candidate" --baseline
patch --dry-run -d "$candidate" -p1 -i "$kit/maintenance/pi-cursor-sdk/0.3.6/compaction.patch"
patch -d "$candidate" -p1 -i "$kit/maintenance/pi-cursor-sdk/0.3.6/compaction.patch"
python3 "$kit/scripts/check-cursor-compaction.py" --package "$candidate"
```

Use `0.1.60` instead on that version; on 0.3.10 use `0.3.10/mac-local-fixes.patch`; on 0.5.3 use
`0.5.3/mac-local-fixes.patch`. Execute each step only after the previous
one succeeds. Never use patch fuzz/force to work around a failed baseline check.

Copy the matching `test/` files into the candidate's `test/` directory and run its
existing Vitest runner:

```bash
cd "$candidate"
./node_modules/.bin/vitest run test/cursor-compaction.test.ts test/cursor-compaction-prepare.test.ts
# 0.3.10 and 0.5.3 also: test/cursor-live-run-auth-recreate.test.ts test/cursor-provider-auth-recreate.test.ts
#   test/cursor-provider-run-finalizer-auth-recreate.test.ts test/cursor-provider-turn-runner-auth-recreate.test.ts
#   test/cursor-model-variants.test.ts
```

Install the candidate's own locked development dependencies if its packaged copy
has no test runner. Do not upgrade dependency versions to obtain one. 0.1.60 and 0.3.6
have 14 focused tests; 0.3.10 has 49 (16 compaction, 29 stale-auth, 4 model-variant); 0.5.3 has 47 (14 compaction,
29 stale-auth, 4 model-variant). WSL 0.3.6 needs its own session-store test stub; do not copy
Mac auth-recreation tests onto it. Tests prove omitted/empty-tool summaries stay
text-only and normal explicit-tool requests still use the bridge after success,
failure and cancellation. On 0.5.3 the summary requests carry Pi's compaction purpose,
which is how Pi 1.x calls them (`ALPI_SUMMARY_PURPOSE=normal` shows the bridge returns
without it). Preserve the package's existing broader tests too.

For 0.3.6, regenerate the three compiled files if porting a change. The verified
compiler emission was TypeScript `transpileModule`, ES2022 target, ESNext module;
original emissions reproduced original dist hashes byte-for-byte. Source-only
Vitest passing is insufficient: test through private `settings.packages` with the
actual package manifest, never `--extension src/index.ts` as a substitute.

## Installed runtime release gates — both machines

1. The Luna extension check is history: no app ships that extension any more (Mac since 2026-11-07, Windows since
   2026-12-27). In its place, list the sign-ins through the installed backend: `xai2`, `xai-i2o` and `cursor` must each
   offer one. See [the runbook](PI-UPGRADE-WINDOWS.md).
2. Verify the adapter through the checker above. Preserve auth/settings/models,
   visibility files, xAI extensions and each platform's npm paths. Do not sync
   credentials or all settings merely to deploy this fix.
3. With a private test session and private settings loading the package normally,
   require actual successful **manual and automatic** compaction events, nonempty
   main/prefix summaries, no Pi toolCall/toolUse or bridge execution escaping the
   summary, followed by a successful ordinary tool turn. Native Cursor tools can
   run internally; do not confuse their internal trace with a leaked Pi tool call.
4. Verify model selection after two compactions through the real Electron surface:
   `apps/desktop/tests/core/compacted-model-switch.spec.ts`. Use the normal lane:
   `pnpm --filter @alamelu-pi/desktop run build`, then
   `pnpm --filter @alamelu-pi/desktop run test:e2e:runner -- apps/desktop/tests/core/compacted-model-switch.spec.ts`.
   On Windows additionally exercise the native backend → `wsl.exe` → Pi path;
   assert the intended resumed session and persisted `model_change`, not just
   absence of an error. Never test by prompting or compacting the owner's task.
   Checks 3 and 4 through the installed backend, with a made-up model and no login: `documents/release-evidence/all-faults-20261228/`,
   `mac.sh` and `windows-wsl.sh` (under a minute each). They belong to every release, also when pi has not changed. Compaction by the
   Cursor adapter itself needs a real Cursor model: after an upgrade of pi or the adapter.
5. Compare the candidate and installed backend hashes on both platforms for the
   same release. Retain Windows node-pty/native executable when shipping only JS.
   Do not copy Mac native dependencies. A future backend hash may legitimately
   differ from September's `af14fa814ae294239522e8e136add88e7f9ecf186e75d3b033b84e42570ccf66`.
6. Record source commit, Pi/adapter versions, loader paths, backend hashes, test
   results and rollback in a dated release record. Keep Windows **pending** until
   installed checks pass. After graceful app close, snapshot protected session
   and config hashes; compare before reopening. Never restore stale history over
   conversations that continued after the backup.

Windows fixture traps: `.bashrc` changes Pi cwd to `/home/ubuntu/playground/lazytrade`.
Seed Pi's exact-session fixture with that cwd and use absolute test-file paths.
An empty newly created session is a false model-switch proof. The September WSL
model advertised 256k, so a 33k auto-compaction fixture needed private reserve250000
and keepRecent1000; assert the event actually happened. Never change production
compaction settings merely to make the test pass.

## Mac release 2026-09-23 — Pi 0.87.1 + pi-cursor-sdk 0.3.10

Pi 0.86+ passes providers messages-only context, so adapters before 0.3.7 lose Pi's system prompt and
tool bridge silently. The Mac moved to 0.3.10 with its local fixes ported (above). The installed
launcher still needs the unbundled `dist/cli.js`; the Luna check, manifest checker, A/B read/system-prompt
probe, 288-ID Cursor model parity, `compacted-model-switch.spec.ts` and the packaged smoke passed on the
installed runtime; private manual and automatic Cursor compactions passed on the candidate. Mock and backup
run stock 0.3.10 on Pi 0.87.1. Plan, audit and evidence: `documents/plan-audit-implementation/`
`pi087_cursor_0310_upgrade_{plan,audit,implementation}.md` and `documents/release-evidence/pi087-mac-20260923/`.
Do not move WSL to Pi 0.86+ before its adapter is upgraded.

## Mac release 2026-10-11 — Pi 1.1.0 + pi-cursor-sdk 0.5.3

The Mac moved from Pi 0.87.1 to 1.1.0 and from adapter 0.3.10 to 0.5.3. Only stale-auth recovery and the
unqualified context-variant model IDs are patched (`0.5.3/mac-local-fixes.patch`); 0.5.x isolates compaction
and branch summaries itself (Pi tags them; the adapter sends them to a tool-less, bridge-less summary agent)
and maps `reasoning_effort`, so those fixes were dropped with the owner's approval. Pi 1.1.0's npm `bin` still
points at `dist/bundle/cli.js`; re-point nvm `bin/pi` to `dist/cli.js` after every `npm install -g`. Stage
candidates with `npm install -g --prefix <dir>`: the Luna extension finds pi-ai only in the global (nested)
layout. Passed: Luna check through `~/.local/bin/pi`, manifest checker, A/B read/system-prompt probe, Cursor
model parity 294/294 with identical context windows, the four provider probes, `compacted-model-switch.spec.ts`,
the packaged smoke (49 providers, 838 models) and the reopened app; private manual and automatic Cursor
compactions passed on the candidate. Mock and backup run Pi 1.1.0 with stock adapter 0.3.10 on their Node
22.22.3 (0.4.0+ needs Node 24; 0.3.10 was tested under Pi 1.1.0 first). Plan, audit and evidence:
`documents/plan-audit-implementation/pi110_cursor_053_upgrade_{plan,audit,implementation}.md` and
`documents/release-evidence/pi110-mac-20261011/`. WSL is unchanged: do not move it to Pi 0.86+ before its
adapter is upgraded, and an adapter 0.4.0+ there needs Node 24.

## Mac release 2026-11-07 — Homebrew pi 1.5.0, stock adapter, no Luna extension, no pi-ai patch

One pi on the Mac (Sudhir: "we want ONE pi install"): Homebrew's `pi-coding-agent` formula. nvm's pi, the
`~/.local/bin/pi` launcher and `~/.local/bin/pi_update_safe` are gone; nvm's Node stays for other tools. Homebrew's pi
runs on Homebrew's own Node whatever is on PATH: the formula's wrapper `exec`s `libexec/bin/pi`, whose first line is
rewritten to `#!/opt/homebrew/opt/node/bin/node` (Node 26.13 on 2026-11-07), so a `brew upgrade` can move pi's Node too.
The app no longer
ships the Luna WebSocket extension (gpt-6-luna works without it) or the pi-ai tool-call-id patch (fixed upstream since
pi 0.82.1); the sign-in bridge finds pi's package behind Homebrew's wrapper (`<keg>/bin/pi` ->
`<keg>/libexec/lib/node_modules/@earendil-works/pi-coding-agent`) as well as under `dist/cli.js` and
`dist/bundle/cli.js`. The Cursor adapter is stock 0.5.3.

Updating pi on the Mac: "sync pi" (alamelu `scripts/server_pi_maintenance.sh`) runs
`HOMEBREW_NO_INSTALL_CLEANUP=1 brew upgrade pi-coding-agent` first, then the Mac login tests and the servers; or run
`brew upgrade pi-coding-agent` or `pi update` (`~/.pi/agent/settings.json` has
`selfUpdateCommand: ["/opt/homebrew/bin/brew","upgrade","pi-coding-agent"]`) for the Mac alone. Then reopen Alamelu Pi:
the app resolves `/opt/homebrew/bin/pi` to the versioned Cellar folder at launch, and a plain `brew upgrade` deletes the
old folder at once, so an open app could not start pi for a new thread; "sync pi" holds that clean-up back and Homebrew's
own 30-day clean-up removes old versions later. Homebrew's wrapper sets `PI_SKIP_VERSION_CHECK=1`, so pi itself no longer
says a new version exists; `brew outdated` does.

The app looks for pi in this order (`lib.rs`): `PI_GUI_PI_BIN`, PATH, `~/.nvm/versions/node/*/bin/pi`, `~/.local/bin/pi`,
`/opt/homebrew/bin/pi`, ... So a new nvm or `~/.local/bin` pi would win over Homebrew's again; do not install one.
Plan, audit and evidence: `documents/plan-audit-implementation/pi_homebrew_migration_{criteria,plan,audit,implementation}.md`.

## Release 2026-12-27 — provider logins, both machines on pi 1.9.0 + stock adapter 0.5.3

Commit `1061091`. Settings > Providers has one Connect / Change Auth button per provider, an honest status and a Test button; open
threads follow a login change. One helper (`apps/desktop/electron/pi-auth-helper.ts`) does every login job in pi's own process, on the
Mac under pi's own Node and in WSL through `wsl.exe`. What to keep in mind when changing or upgrading:

- **Never use pi's `set_auto_retry` over RPC:** it writes to pi's global `settings.json`. Test switches retries off in memory only.
- **Never kill a closing pi early:** a subscription renewal has already used up the old login while it waits. Close its input and wait.
- **pi opens a thread on another model without saying so** when the thread's own provider is gone. The driver compares pi's answer
  with the thread's file and asks for a choice.
- **pi 1.9.0 creates its `sessions` folder only with the first saved thread,** and its catalogue has no `gpt-4-turbo`.
- **What a provider says about a refused login is never shown:** it can repeat the key (`user-facing-errors.ts`).

Windows moved from pi 0.85.1 + adapter 0.3.6 straight to this set. Criteria, plan, audit and results:
`documents/plan-audit-implementation/provider_auth_change_{criteria,plan,audit,implementation}.md`. For Sudhir:
`documents/provider_login_guide.html`.

## Release 2026-12-27 (evening) — usage per thread, no pi left behind; still pi 1.9.0 + stock adapter 0.5.3

Commit `3859c26`. A line at the message box shows context, tokens and cost of the thread; a click shows them by model. When the app is
gone (killed or crashed), its backend and pi end by themselves. What to keep in mind when changing or upgrading:

- **The rows follow pi's own split** (`getUsageCostBreakdown` in pi's `usage-totals.js`), rebuilt in `packages/pi-rpc-driver/src/session-usage.ts`
  from the thread's file; the totals come from `get_session_stats`. Where the two differ, or one gives no answer, the window shows **no line**. If the line
  disappears after an upgrade, check first whether pi's totals still match the rows.
- **Flat plans are a list,** `apps/desktop/src/flat-plan-providers.json`. A new flat plan is one word there. Subscriptions are recognised by themselves.
- **pi gives no context right after a compaction** (`tokens: null`) until the next reply.
- **The backend ends when its input closes** (`tauri-backend-transport.ts`), the same way as on "shutdown", and pi gets its 18 s. Quitting starts only
  once: a second quit would cut the saving of a login short.
- **The Mac app needs signing after `pnpm run package:tauri`:** `node scripts/sign-tauri-candidate.mjs` in `apps/desktop`.

Criteria, plan, audit and results: `documents/plan-audit-implementation/usage_per_thread_{criteria,plan,audit,implementation}.md`. For Sudhir:
the part "Usage per thread" in `documents/provider_login_guide.html`.

## Release 2026-12-27 (night) — model presets; still pi 1.9.0 + stock adapter 0.5.3

Commit `e918e6b`. Favourites beside the model name: one click sets account, model and thinking level. What to keep in mind when changing or upgrading:

- **The list is in the app's own `ui-state.json`** (`modelPresets`), on each machine by itself, never in pi's files. An older app version starts without the
  presets and **writes the file without them**, so copy `ui-state.json` before going back.
- **The model goes first, then the level:** pi sets a level of its own when the model changes. Until both are done the window sends nothing in that thread.
- **The levels of each model come from pi** (`AgentSession.prototype.getAvailableThinkingLevels` in `pi-auth-helper.ts`). If pi stops giving them, no preset is greyed for its
  level and pi quietly uses a level the model supports. After an upgrade the test "tells the thinking levels that pi has for each model" in `external-pi-auth-bridge.test.mjs` shows it.
- **Core window tests in three parts at once** (`--shard=1/3` to `3/3`). Four overload the Mac, and tests that wait 5 s for pi then fail one at a time.

Criteria, plan, audit and results: `documents/plan-audit-implementation/model_presets_{criteria,plan,audit,implementation}.md`. For Sudhir:
the part "Model presets" in `documents/provider_login_guide.html`.

## Release 2026-12-28 — continue with another model after a failure; still pi 1.9.0 + stock adapter 0.5.3

Commit `bce045e`. After a used-up limit, a failed login or a model at capacity, a strip above the message box offers the presets and the other models. What to keep in mind when changing or upgrading:

- **Which failures count is a list,** `apps/desktop/src/continue-after-failure.json`, taken from Sudhir's real failures; so is the sentence that is sent. A new wording goes into the list, not into code. After an upgrade, look at new error texts in his threads if the
  strip doesn't show when it should.
- **The model and level shown come from pi:** after every change of model or level, and in a new thread, the driver asks `get_state` (`takeUpChange`, `createSession` in `pi-rpc-driver.ts`). pi picks a level of its own after a model change and quietly
  replaces one the model doesn't have. If pi stops telling, the app shows no level and says so, rather than guess.
- **A model or level picked by hand and a click on the strip keep each other out** in a thread until they are done (`changeByHand`, `continueWithModel` in `app-store-composer.ts`). Every new way to change a model must go through one of the two, or a
  message can go to a model he didn't choose.
- **"No API key found for ..." as pi's answer to a message means pi never took it.** Then the message itself is sent again, not "Please carry on". If an upgrade changes that wording, it must match both `login` and `refused` in the
  list. Only pi's no to the message itself counts (the answer to `prompt`); the same words in a later failed reply don't.
- **What waits in the message box belongs to the window.** The backend doesn't clear it after a pick; only the window knows what is in it at that moment.

Criteria, plan, audit and results: `documents/plan-audit-implementation/continue_after_failure_{criteria,plan,audit,implementation}.md` and `thinking_level_shown_criteria.md`. For Sudhir: the part "Continue with another model" in
`documents/provider_login_guide.html`.

## Release 2026-12-28 (evening) — two small old faults; still pi 1.9.0 + stock adapter 0.5.3

Commit `9201146`. What to keep in mind when changing or upgrading:

- **One pi per thread, also while it is being opened.** `openSession` in the driver and `openThread` in `app-store.ts` give everyone who asks meanwhile the same opening. Until pi has the thread, it is in `openingSessions` and the window keeps Send off there. Every new way to open a
  thread must go through them, or a second pi replaces the first and a message comes back unsent.
- **A typed `/model` or `/thinking` that pi refuses is put back by the store** (`runTypedChange`), not by the window: the window's own save would wipe the red line with the reason.

Criteria, plan, audit and results: `documents/plan-audit-implementation/two_small_faults_{criteria,audit,implementation}.md`.

## Connection, copies and cleanup

Canonical source: `https://github.com/upaayan/alamelu-tauri`.
Mac checkout: `/Users/sudhirjha/playground/alamelu-tauri`.
An editable Mac adapter checkout at `/Users/sudhirjha/playground/pi-cursor-sdk`
is not Git-backed; these retained patches are its durable recovery source.

Windows connection uses `s3://sudhir-windows-relay`, region `ap-south-1`. Upload a
unique `relay_cmd_<id>.sh`, then fetch `relay_response_<id>.txt`. Response arrives
when the WSL script exits. Save it; do not resubmit an unresolved mutation. Use
absolute executables and narrowly scoped paths. Do not blindly run the old broad
`windows-sync.sh` credential sync for this task.

A copy of this kit lives outside installers on both sides:

- Mac: `~/Library/Application Support/Alamelu Pi/maintenance-kit`
- WSL: `/home/ubuntu/.local/share/alamelu-pi-maintenance`
- Windows: `C:\Users\Asus\AppData\Local\Alamelu Pi Maintenance`

Future Tauri packages also include it under their resources `maintenance-kit/`.
The kit contains this checklist, the Pi runbook, adapter patches/tests/manifest,
and the two runtime checkers plus protection tests. The full app gate requires
this repository and its dependencies; the standalone kit is for runtime checks
and recovery. Synchronize these copies after changing the canonical files.

Keep one viable rollback of changed runtime files. Remove only owned relay keys,
private fixture sessions and staging directories after all test children exit.
Keep concise evidence and do not delete owner history or unrelated backups.
September live evidence remains in WSL's `.pi/agent/backups/compaction-windows-20260914`.
The Mac's copies of it and of `cursor-compaction-implementation-qrgjrw_u` are removed with the rest of
`~/.pi/agent/backups` in the 2026-11-07 clean-up (Sudhir: no backup junk).
