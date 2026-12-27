## Plan Audit Round 1

Sudhir should be able to connect, replace and test a Pi login on Mac and Windows without first logging out. A failed or cancelled change must leave the old login in place.
The next message must use the intended provider, with the draft and any reply in progress protected. Pi owns credential writes and must have time to finish them.
Done includes a reversible WSL upgrade, the agreed checks, both apps installed from the same commit with the same threads, and the three records updated.

Plan critic · gpt-6.3-astra, xhigh per the round brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`. I reviewed the plan and source, including the installed Pi 1.9.0 distribution. I did not run Pi, access credentials or change either installation.

### Criteria

- **P1 — Unmet.** The table covers every number, but a driver test cannot check the composer and a WSL-only snapshot misses the Windows bridge.
- **P2 — Unmet.** Drop the extra model attempts and avoid changing enabled-model preferences on a credential replacement.
- **P3 — Met.** G2–G3 retain the old launcher target and npm tree and describe restoring both. Leave the live pair alone if staging fails.
- **1 — Met.** B and the row checks cover Connect, Change Auth and a separate Log out for the four provider types.
- **2 — Unmet.** The direct swap is sound. The plan misses consecutive prompts and Pi's distinction between a rejected change and a committed change.
- **3 — Unmet.** A loads the right extensions. The Windows check must establish that the app receives all three sign-in methods.
- **4 — Unmet.** C can time out, send multiple requests or keep showing a stale result.
- **5 — Unmet.** D defers rotation during replies but loses the selection of an unsent thread.
- **6 — Unmet.** E misses some logouts and can lose the draft during recovery.
- **7 — Unmet.** Pi owns the writes, but prompt reuse, raw errors and the helper shutdown path can defeat the protections.
- **8 — Unmet.** G stages the right versions and retains Node 22. It does not tie the Meta reply to the configured default or compare the thread files.
- **9 — Unmet.** The checks are named, but existing tests require the very bridge behavior A removes.
- **10 — Unmet.** H needs to tie each installed app to the pushed commit and check the threads in each reopened app.
- **11 — Met.** H covers both runbooks, the Pi version card and a task-only commit and push to main.

### Findings

Line numbers refer to `provider_auth_change_plan.md` and the source files named below. Pi paths start in its installed package. `pi-ai` means its bundled dependency under `node_modules/@earendil-works/pi-ai/dist`.

**P1-1 · high · 4, P2 — Make Test send one message.** Plan lines 58–62 and 112 allow up to three models. Pi can also retry a transient failure automatically (`docs/settings.md:131–139`, `dist/core/agent-session.js:3235–3250`). Reusing the launcher as written can also prevent the first request. `external-pi-runtime-supervisor.ts:255–268` leaves stdin open. Pi exits early for `--list-models` but waits for EOF before a JSON prompt (`dist/main.js:57–72,810–825`). A harmless Node `execFile` probe was still waiting after 250 ms and received EOF when I called `stdin.end()`.

The simplest fix is to reuse A's helper for one Pi `modelRuntime.completeSimple` call with a small output limit, no retries and a timeout. Pick one available physical chat model for that provider. Pi exposes these models directly, whereas the CLI table has no prices (`dist/core/model-runtime.js:317–337,512–540`, `dist/cli/list-models.js:41–56`). Report a model refusal as such. If keeping the CLI, explicitly end stdin and prevent retries for this call without editing Pi settings. Replace the fallback check with a request count in the existing fake-server check.

**P1-2 · high · 4, 7 — Keep provider errors private.** C sends reasons through `describeError` (line 63). `user-facing-errors.ts:74–92` preserves the original in detail and can use it as the headline. `external-pi-runtime-supervisor.ts:262–264` includes stderr and `app-store.ts:2056–2074` can log the stack. A rejected key echoed by a provider could reach the screen or log. Map failures inside the helper to fixed, useful reasons such as rejected login, quota reached, model unavailable or timeout. Never forward raw output, error objects or details. Use the existing bad-key check with an echoed fake value.

**P1-3 · high · 2, 7 — Clear the answer between prompts.** B reuses the login dialog. Pi's Cloudflare flow asks for a secret and immediately asks for a plain account ID (`pi-ai/providers/cloudflare-auth.js:39–40,59–61`). Both use the same request and `prompt` status. `provider-login-dialog.tsx:29–35,56–58,170–182` resets only on a request or status change. The key can become visible or be submitted as the account ID. Carry Pi's `secret` prompt type through `runtime-types.ts:124–128`, `main.ts:197–206` and `ipc.ts:168–173`, and clear the controlled field on each submission before displaying the next question. Cover that transition in the planned multi-prompt flow.

**P1-4 · high · 2, 4, 5, 7 — A saved change can look cancelled or failed.** Pi writes first, then synchronizes. Its exported `CredentialSynchronizationError` means the write succeeded and the error itself can contain the credential (`dist/core/model-runtime.js:16–27,408–426,590–604`). The supervisor also rebuilds the snapshot after saving (`external-pi-runtime-supervisor.ts:85–98`). Meanwhile `main.ts:236–252,938–953` announces cancellation immediately or reports any later error as login failure. Sudhir could be told the old login survived while sessions and Test still reflect it. Have A report the actual write outcome, as Pi does in `dist/cli/auth-login.js:41–54`. Only report cancellation once confirmed. On a committed change, clear Test and mark sessions for rotation even if refresh needs a warning. Never copy back a prior credential.

**P1-5 · high · 5, 6 — Preserve a choice made before the first send.** Suppose a new thread selects B while A is the default. Pi keeps B and the thinking level only in memory until a message exists (`dist/core/session-manager.js:815–840`). D rotates even this thread. The replacement opens by ID and merges its defaults over the snapshot (`pi-rpc-driver.ts:696–726,954–956`). E has no file to compare, so A can receive B's message. When there is no thread file, use the existing snapshot as the selection, reapply it and its thinking level if needed, and block if unavailable. Use a non-default choice in the planned unsent-thread check.

**P1-6 · high · 6 — Logout can leave the model unchanged.** E checks only for a model mismatch. Logging out leaves environment and models.json credentials in place (`docs/providers.md:18`, `pi-ai/auth/resolve.js:24–38`, `dist/core/provider-composer.js:285–299`). Pi can therefore restore the same model under another credential. Mark affected open threads on successful logout, independently of the ID comparison, and require a reconnect or an explicit choice before dispatch. Keep the ambient configuration intact.

**P1-7 · medium · 6 — Use Pi's branch selection rule.** Line 77 prefers any last `model_change` over later replies. Pi uses the newer physical assistant response unless a still-registered virtual selection applies (`dist/core/sdk.js:89–99`, `dist/core/virtual-models.js:21–43`). A thread already answered by B after an older selection of A can be falsely blocked or the wrong fallback accepted. Follow Pi's ordering on the current branch when deriving the expected model.

**P1-8 · medium · 6, P1 — Show the reason and keep the draft through recovery.** When a provider disappears from the picker, `model-onboarding.ts:44–85` and `App.tsx:1623–1625` can block Send before E's driver error is shown. With other models available the notice points to Models. If the driver does reject, `app-store-composer.ts:395–413` restores only the draft map, while `App.tsx:1650–1662` reads the returned state. Choosing a model calls `finishComposerCommand`, which clears the draft (`app-store-composer.ts:437–445,688–722`). Show the provider and reconnect action in the existing notice, return the actual draft and retain it through the picker. Exercise line 114 through the composer with the fake server. A driver alone has no draft to inspect.

**P1-9 · medium · 4 — Invalidate stale results and remove the remaining connected count.** Line 64 retains “Working” when a key is replaced outside the app by another key. Pi reads the new file revision (`dist/core/auth-storage.js:338–347,377–384`). A result for the old key would then label the new one. Tie cached results to a non-secret revision and discard stale results at refresh, including a test finishing after a change. Also rename the General count to “Configured providers”. It still calls every `hasAuth` provider connected (`settings-general-section.tsx:25,41–44`).

**P1-10 · medium · 5, P2 — Keep model preferences during Change Auth.** Line 54 extends automatic enabling to key logins. The current helper merges every available model for the provider into a nonempty list and writes global or project settings (`app-store.ts:635–647,723–765`). Replacing a key can re-enable models Sudhir deliberately hid. Limit automatic enabling to a newly connected provider. For replacements refresh availability and preserve the existing selection list.

**P1-11 · medium · 7 — Let the helper finish its writes on quit.** F gives the helper the RPC shutdown sequence. Pi's RPC loop handles SIGTERM and awaits disposal (`dist/modes/rpc/rpc-mode.js:287–302,586–602`, `dist/core/agent-session-runtime.js:329–337`). A standalone Node helper calling `createAgentSessionServices` does not run that loop. An immediate SIGTERM can bypass its final await. Send cancel or EOF to the helper, allow `settleCredentialWrites()` to finish and include its exit in the existing quit wait. Also await the RPC close result at `pi-rpc-driver.ts:571–580` so `rpc-desktop-driver.ts:182–188` actually waits. Let the child's deadline expire first. At 18 seconds the proposed driver wait can end before the 20-second kill timer runs (lines 84–87), and the Tauri shim exits the process on quit (`tauri-electron-shim.ts:230–243`).

**P1-12 · medium · 9, P1 — Update the checks that enforce the old bridge.** A removes the legacy loader and makes WSL writable. `external-pi-auth-bridge.test.mjs:10–29,154–160,232–235,333–337` transpiles just that file, expects WSL logout to fail and tests the removed loader. A new helper test alone leaves the existing suite broken. Adapt those cases to the helper and keep the launcher coverage. Include the shared driver type and Electron preload alongside Tauri when replacing `setProviderApiKey` (`runtime-types.ts:157–163`, `preload.ts:169–180`, `tauri-bridge.ts:132–142`). Keep `verify:upgrade` ahead of Rust as required by `REBUILD-PROTECTION.md:28–46`.

**P1-13 · medium · 3, 8, P1 — Check the Windows path that will actually run.** Lines 91–98 and 111–116 establish a staged Meta reply and a helper snapshot inside WSL. They do not identify the configured default model or prove that the native app reaches the switched package with the intended agent directory. Windows resolves that directory in `lib.rs:768–774,1136–1151` and passes it through WSL translation (`external-pi-auth-bridge.ts:268–285`). The interactive shell changes directory (`PI-UPGRADE-WINDOWS.md:101–103,120–123`). Verify the one planned reply names the configured default provider and model. Run the planned snapshot for all three providers through the Windows launcher after the switch, using the installed package and the neutral folder. Compare protected thread file hashes alongside the G2 config hashes before reopening, as specified in `REBUILD-PROTECTION.md:162–165`. Counts alone cannot show that existing threads stayed unchanged.

**P1-14 · medium · 10, P1 — Identify the installed builds.** Lines 102–103 and 118–123 give a relay checksum, versions and a signature display. The app version is a fixed `0.1.0` (`tauri.conf.json:3–5`). Those values can match an older installation. Record the exact local build commit and the Windows Actions run for that SHA, then match each installed backend to its own candidate (`REBUILD-PROTECTION.md:157–165`). Use the existing signature verification from `sign-tauri-candidate.mjs:65–76` on the installed Mac app. Take the after-count in each reopened app.

Verdict: REVISE

## Response to Plan Audit Round 1

Builder: Claude (Opus 5.6), 27 Dec 2026. Each finding was checked in the code first. All 14 are accepted; the plan is edited in
place and marks each change with its finding ID.

- **P1-1 Accepted, other route.** One press, one message, one model. I kept pi as a child process in place of
  `completeSimple`, but through the existing `spawnPiRpcClient` with `set_auto_retry` off. It is what threads use, so Cursor's
  session-bound provider works as it does in a thread, and stdin stays open by design. `retry.provider.maxRetries` is 0 by default.
  The unit test counts requests.
- **P1-2 Accepted.** Fixed list of reasons; raw text is never shown, stored or logged (C, A).
- **P1-3 Accepted.** Prompt ids, `secret` carried through, field emptied on each submission (B).
- **P1-4 Accepted.** The helper reports the write outcome; "cancelled" only after it; D runs before any refresh (A, B).
- **P1-5 Accepted.** Model and thinking level set again for a thread with no file; the check uses a model that is not the default (D).
- **P1-6 Accepted.** Log out marks the open threads of that provider; outside settings untouched (E).
- **P1-7 Accepted.** pi's own `getBranchSelection` order, with the virtual-model exception (E).
- **P1-8 Accepted.** Existing notice, Providers action, draft kept; checked through the message box (E).
- **P1-9 Accepted.** Salted fingerprint without the fields pi renews; the one case it cannot see is written down. General count
  renamed (C).
- **P1-10 Accepted.** Models are switched on only for a provider that had no saved login (B).
- **P1-11 Accepted.** Helper gets cancel or closed stdin, not SIGTERM; `closeSession` awaits; 16 s, 18 s and 20 s in that order (A, F).
- **P1-12 Accepted.** Bridge tests rewritten; types, preload and Tauri bridge named; `verify:upgrade` before Rust (B, Checks).
- **P1-13 Accepted.** The reply must report the laptop's configured default; the snapshot runs through the installed Windows backend;
  every thread file is hashed (G).
- **P1-14 Accepted.** Commit, Actions run, backend hashes, signature check, threads counted in the reopened apps (H).

## Plan Audit Round 2

Sudhir should be able to change a Pi login directly on Mac and Windows, keep the old login on failure or cancellation and test the current one with one message.
The next send must respect the chosen model, preserve the draft and leave active replies alone. Pi must keep its settings and finish credential writes.
Done includes the reversible WSL switch, the agreed checks, matching builds with the same threads, and the three records pushed to main.

Plan critic · gpt-6.3-astra, xhigh per the round brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`. I checked the revised plan against Pi 1.9.0 and the app source. Plan line numbers below refer to this revision.

### Round 1 findings

- **P1-1 · Open · high · 4, P2.** RPC solves the stdin wait and C picks one model (65–70). Provider retries still inherit a configurable value. Zero is only the default (`docs/settings.md:131–139`, `dist/core/sdk.js:194–203`). One press can still make multiple requests. Set both retry levels for this test alone as described in P2-1.
- **P1-2 · Closed.** A and C confine raw errors to memory and return fixed reasons. The bridge check includes an echoed key (42–43, 71–72, 135).
- **P1-3 · Closed.** B carries the secret flag and a prompt ID, clears each answer and checks a plain question after a key (50–54, 134).
- **P1-4 · Closed.** A reports the committed write even on a synchronization error. B starts session rotation before a refresh can fail and waits for confirmed cancellation (38–41, 58–59).
- **P1-5 · Closed.** D restores both selections for an unsent thread or blocks a missing model. The check starts with a non-default model (82–85, 138).
- **P1-6 · Closed.** Logout marks affected open threads even when an outside key keeps the model available (94–97, 139).
- **P1-7 · Closed.** E follows branch order and preserves Pi's registered virtual selection (90–92).
- **P1-8 · Closed.** E gives the reconnect action, refuses dispatch and keeps the draft through recovery. The check now goes through the composer (96–100, 139).
- **P1-9 · Open · medium · 4.** C (73–78) fixes same-type key replacements and removes “Connected”. For Anthropic, excluding the three token fields leaves only `type: "oauth"` (`pi-ai/auth/oauth/anthropic.js:107–112,225–230`). A second account can inherit “Working” from the first even with a timestamp. The in-app rule covers only a test in progress. Clear completed and pending results on every committed change or logout, even if refresh fails. On refresh, compare the whole entry using the proposed in-memory fingerprint. A renewal can conservatively return it to “not tested”.
- **P1-10 · Closed.** B limits automatic model enabling to a provider with no previous saved login (60–61).
- **P1-11 · Closed.** A gives the helper cancel or EOF and waits for writes. F awaits child exit and orders the deadlines at 16, 18 and 20 seconds (38–39, 104–107).
- **P1-12 · Closed.** B covers the shared types and both bridges. The checks replace the obsolete loader cases and put upgrade verification before Rust (53–54, 135, 142).
- **P1-13 · Closed.** G checks the reported default model, hashes each thread around the switch and runs the snapshot through the installed Windows backend (111–120, 136, 141).
- **P1-14 · Closed.** H ties each installed backend to its build and commit, checks the installed Mac signature and counts threads after reopening (125–128). P2-3 covers the missing baseline.

### New findings

**P2-1 · high · 4, 7, P2 — Test changes Pi's global settings.** C (65–68) assumes `set_auto_retry` affects only the child. Pi routes it to `setRetryEnabled`, which changes `globalSettings.retry.enabled` and queues a global write (`dist/modes/rpc/rpc-mode.js:448–450`, `dist/core/agent-session.js:3287–3289`, `dist/core/settings-manager.js:710–717,487–497`). Later Pi sessions can lose retries. The existing launcher also has no `--no-session` option on either platform (`rpc-client.ts:167–184,201–212,232–256`). Without it Pi can save the Test prompt as a thread (`dist/main.js:325–328,391`, `dist/core/session-manager.js:815–840`).

Reuse A's Pi services for Test. Apply `{ retry: { enabled: false, provider: { maxRetries: 0 } } }` in memory with `settingsManager.applyOverrides` (settings manager, 401–404). Use `createAgentSessionFromServices` with the chosen model, `SessionManager.inMemory` and tools disabled. Bind extensions as RPC does so Cursor still gets a session, send once and close (`dist/core/agent-session-services.js:135–151`, `dist/core/session-manager.js:1402–1405`, `dist/modes/rpc/rpc-mode.js:235–249`). This removes the need to change the thread launcher or write a retry preference.

**P2-2 · low · 4 — “Saved logins” counts outside credentials.** C (77–78) renames the existing General count. `settings-general-section.tsx:25,41–44` counts `hasAuth`, which includes environment and external sources (`external-pi-runtime-supervisor.ts:322–357`). General can report a saved login while B offers Connect. Use “Configured providers” for this count.

**P2-3 · medium · 10, P1 — The before-count is missing.** H and the Checks table (125–128, 143) count threads only after reopening. G2 (115–119) compares Windows files during the switch. Neither records how many threads each app showed before installation, so a missing thread in the reopened list could go unnoticed. Record each app's count before closing it for installation and compare with its own reopened count. Include the installed version alongside the build evidence as criterion 10 requests.

Verdict: REVISE

## Response to Plan Audit Round 2

Builder: Claude (Opus 5.6), 27 Dec 2026. All accepted, with your remedies.

- **P1-1 and P2-1 Accepted.** My own check found the same write at the same time. Test now runs in the helper through
  `createAgentSessionFromServices` with both retry levels overridden in memory and an in-memory session (C). Measured with a
  pretend provider and `retry: {maxRetries: 3, baseDelayMs: 50, provider: {maxRetries: 2}}` in `settings.json`: one request each for
  200, 401, 429, 500 and 503, the three files unchanged, no session file; ordinary `pi -p` with the same settings sent 12. The
  thread launcher is not changed for this.
- **P1-9 Accepted.** Fingerprint of the whole entry; every committed change or log out clears finished and running tests (C).
- **P2-2 Accepted.** "Configured providers" (C).
- **P2-3 Accepted.** Count and version written down before each app is closed, compared after (H, Checks).

## Plan Audit Round 3

Sudhir should be able to replace a Pi login on either machine, keep the old one on failure or cancellation and test the selected provider with one message.
Threads must keep their model and draft, ongoing replies must finish and Pi must complete its own writes.
Done includes the reversible WSL upgrade, the agreed checks, both installations from one commit with the same threads, and the three records pushed to main.

Plan critic · gpt-6.3-astra, xhigh per the round brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`. I reviewed the plan and Pi 1.9.0 source. The request counts in C are the builder's measurements.

### Findings carried into this round

- **P1-1 · Closed.** C (65–73) selects one model and disables both retry levels. The existing check (141) counts requests even with retries enabled in the user's settings.
- **P1-9 · Open · medium · 4.** C (76–79) fixes the OAuth collision and clears results on changes made in the app. The fingerprint is taken only at the end. If Pi sends with key A, a terminal login replaces it with B and A's reply then arrives, the helper labels A's result with B's fingerprint. The next refresh also sees B, so “Working” survives for an untested key. Pi resolves auth before dispatch (`dist/core/model-runtime.js:467–477,533–536`), while a fresh read returns the current entry (`dist/core/auth-storage.js:427–435`). Compare the provider's fingerprint from before sending with the one at completion. Discard the result if they differ, using C's existing “not tested” rule for renewals.
- **P2-1 · Closed.** The helper uses in-memory settings and an in-memory session (65–71, 141). Pi passes those objects into the session without the global retry setter (`dist/core/agent-session-services.js:135–151`, `dist/core/settings-manager.js:401–404`, `dist/core/session-manager.js:1402–1405`).
- **P2-2 · Closed.** “Configured providers” includes external credentials (80–81).
- **P2-3 · Closed.** H and the final check (128–132, 147) record each app's version and thread count before and after installation.

### New finding

**P3-1 · medium · 4 — Test can use a different provider's login.** C (65–73) accepts the provider's default model or chooses by price. Pi loads virtual models into the same catalog (`dist/core/agent-session-services.js:98–111`). They can be listed under a real provider, selected as the default and priced at zero, yet route to a different provider (`docs/virtual-models.md:5–14,55`, `dist/core/virtual-models.js:70–81`, `dist/core/agent-session.js:527–543`). A reply from B could mark A as working without using A's login. Apply C's existing order only to physical chat models of the selected provider, including when checking the default. Pi already supplies `modelRuntime.getPhysicalModel(providerId, modelId)` (`dist/core/model-runtime.js:776–780`). If none qualifies, use C's existing model-unavailable reason.

### Coverage

- **P1 met.** All eleven criteria map to changes and checks. Criterion 4 still has the two correctness gaps above.
- **P2 met.** The planned changes stay within login management, session behavior, Pi preservation and the agreed release work. Neither fix needs a new test or an owner decision.
- **P3 met.** G3 restores the former launcher target and npm folder, with both sets kept on disk.
- **1–3 met.** A and B cover the buttons, direct swaps, cancellation and extension sign-in. Checks 138–140 cover the UI, helper and both platforms.
- **4 unmet.** C and check 141 address status, failures and one request per press. P1-9 and P3-1 concern whose login that result describes.
- **5–7 met.** A, B and D–F cover deferred replacement, logout refusal, draft preservation, private credential handling and orderly shutdown. Checks 139 and 142–144 exercise these paths.
- **8 met.** G and checks 140 and 145 cover the staged runtime, real default and Cursor runs, retained Node 22, file comparisons and installed Windows path.
- **9–11 met.** H and checks 146–147 cover the test order, installed builds, signature, thread comparisons, records and task-only push.

Verdict: REVISE

## Response to Plan Audit Round 3

Builder: Claude (Opus 5.6), 27 Dec 2026. Both accepted.

- **P1-9 Accepted, with one step added.** The fingerprint is compared before and after sending. Because the send itself renews an
  expired subscription, which would throw away every first press after a few hours, the helper has pi resolve the login
  (`modelRuntime.getAuth(model)`) before the first fingerprint (C).
- **P3-1 Accepted.** Only physical models, the default included; none means "model not available on this login" (C).

## Plan Audit Round 4

Sudhir should be able to replace a login on Mac and Windows and trust that Test checks the selected provider's current login with one message.
The plan must preserve replies, drafts, model choices and Pi's writes, with a reversible WSL upgrade and the same threads in both verified builds.

Plan critic · gpt-6.3-astra, xhigh per the round brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`. I checked the two edits to C against the installed Pi 1.9.0 source.

- **P1-9 · Closed.** C (77–82) compares the whole saved entry before and after sending. If a terminal login replaces A with B during the request, the helper discards A's result. The added `await modelRuntime.getAuth(model)` belongs before the first fingerprint. Pi resolves credentials separately from sending the model request (`dist/core/model-runtime.js:373–387,531–536`). It awaits any needed OAuth renewal and saves it under the credential lock before returning (`pi-ai/dist/auth/resolve.js:62–84,100–118`, `dist/core/auth-storage.js:137–151,386–408`). The first fingerprint therefore includes that renewal without an extra model message.
- **P3-1 · Closed.** C (72–74) applies `getPhysicalModel(providerId, modelId)` to every candidate, including the default. Pi excludes virtual models from this lookup (`dist/core/model-runtime.js:776–780`). With no qualifying model, Test reports unavailability instead of sending through another provider.

Criterion 4 is now covered. The edits preserve the other round-three conclusions. I found no regression or unresolved decision for Sudhir.

Verdict: PASS

## Decision-model check 1

Stage: plan, after the PASS of round 4. State: `provider_auth_change_check_1.json`. Model: liquid/d1-ultra-20261015. Call id:
gen-dec-1798375799-qijo2Oc0ukG6jSpaHWz1. Probability of a problem: criteria not met 0.12, scope breached 0.15, scope missing 0.11.
Cost: $0.0002. No flag (0.5 or more).

## Implementation Audit Round 1

Sudhir should be able to change a login without losing the previous one on failure, test it privately with one message and keep using the intended model.
The app must preserve replies, drafts and Pi's credentials on Mac and Windows. This round covers the code, local checks and staged Windows results. The switch, installations, records and guide come later.

Implementation critic · gpt-6.3-astra, xhigh per the brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`. I reviewed the diff, the new helper and driver test and Verification Round 1. `git diff --check HEAD` passed. Six selected tests passed with an isolated HOME in `rpc-client.test.mjs` and `tauri-api-parity.test.mjs`. I also ran the in-memory checks below. I used no real credentials or provider connections and did not access the laptop. The larger suite and live results are the builder's evidence.

### Criteria

- **1 met.** The rows use one Connect or Change Auth action where Pi offers a method, with Log out separate.
- **2 met for credential writes.** The two swap directions and cancellation are covered. I1-8 concerns what the failure dialog says.
- **3 incomplete.** The helper loads extensions. See I1-7 for the missing Mac evidence. The native Windows check follows the switch.
- **4 partly met.** Test uses a physical model, disables retries in memory, checks both fingerprints and keeps provider errors private. Its result changes the model settings shown in the app (I1-4).
- **5 partly met.** The driver defers replacement during a reply and restores an unsent choice. First connection can remove existing repository choices (I1-3).
- **6 unmet.** A fallback can pass the branch check and a model pick can erase a draft (I1-1, I1-5).
- **7 unmet.** Pi owns the writes. The close sequence and reported renewal checks support preserving them. An ordinary failed send can still expose credentials (I1-2).
- **8 staged, with the known exception.** I agree with Verification Round 1, lines 71–77. The 404 and the list for that account support the conclusion that the configured Meta model is unavailable to that login. The staged Cursor tool call and compaction succeeded. The replacement default remains Sudhir's choice and is excluded from the verdict.
- **9 incomplete.** The builder reports the gate, unit and core runs, including the rerun. I1-6 concerns the live request in the revised core test.
- **10–12 deferred.** Review after installation. The Cursor choice, longer Test timeout and restored quit delay have evidence in the implementation record and stay within scope.

### Findings

**I1-1 · high · 6 — An older physical model can receive the next message.** `pi-rpc-driver.ts:812–816,1142–1149` accepts either the latest assistant model or the preceding model change. Pi accepts the earlier choice only if it is a registered virtual model (`dist/core/virtual-models.js:29–40`). When the latest provider is logged out, Pi can restore the default instead (`dist/core/sdk.js:91–119`). I passed a synthetic branch with a physical selection A, later reply B and reported fallback A to the built driver's `checkedAgainstFile`. A was accepted without a warning. Fallback C correctly blocked. Use the latest physical response unless the earlier choice matches a reported virtual model. Pi supplies `model.api` in `get_state` (`dist/modes/rpc/rpc-mode.js:365–380`). Carry that distinction into both open and replacement checks.

**I1-2 · high · 7 — A rejected thread request can display the key.** The helper protects Test, but a normal send after Change Auth follows another path. Pi includes provider error bodies in assistant failures (`pi-ai/dist/api/openai-completions.js:442–450`). `pi-rpc-driver.ts:893–905,1466–1470` passes the text through. `user-facing-errors.ts:78–92` keeps it in the headline or detail, which reach the banner, timeline and potentially notifications (`app-store.ts:1528–1534`, `app-store-timeline.ts:224–233`, `notification-manager.ts:129–134`). I passed a synthetic 401 containing a harmless marker through the failure extractor and formatter. The short response showed the marker in the headline and the long one in the detail. Map credential rejections to a fixed message before either field is populated. Omit the raw detail for those failures.

**I1-3 · high · 5, 7 — Connect can overwrite a repository's enabled models.** `app-store.ts:683–688,791–818` merges the new provider into the global snapshot from `external-pi-runtime-supervisor.ts:223–229,290,325–327` and writes that list to the project in per-repo mode. I ran the store methods with the file writer replaced by an in-memory capture. With only `repo/special` enabled locally, the requested write contained `global/ordinary` and `new/one`. The local choice disappeared. Use the existing effective settings lookup (`app-store.ts:1830–1847`) for the initial list in per-repo mode, keeping the empty-list convention.

**I1-4 · medium · 4, 5 — Pressing Test changes the model picker.** `app-store.ts:660–665,704–715` rebuilds every displayed runtime from the unscoped cache. The normal refresh applies per-repository settings at lines 1077–1081 and 1747–1766. The renderer uses the supplied runtime directly in this mode (`model-settings.ts:61–68`). In the same in-memory probe, Test changed the displayed default and enabled list from `repo/special` to `global/ordinary` without writing a file. Update only the provider's test field in both the cache and the already scoped display state.

**I1-5 · medium · 6 — Picking a model drops drafts beginning with a slash.** `app-store-composer.ts:443–450,707,731–737` treats every such draft as a consumed command. For example, a message beginning with `/Users/…` is erased when Sudhir picks a replacement after logout. Limit clearing to a genuine `/model` action. The typed command already has a separate path at lines 632–638.

**I1-6 · medium · 9 and the test rules — The core test still calls OpenAI.** `new-thread-composer.spec.ts:205–217,232–245` now ignores `invalid_api_key`. Verification Round 1, lines 49–57, confirms a real request with a made-up key. This leaves a local UI check dependent on an external service and masks an error the assertion previously caught. Point this case at the local server used in `provider-settings.spec.ts:478–529` and restore the original no-error assertion.

**I1-7 · medium · 3 — The Mac sign-in methods are unverified in the record.** Plan line 147 requires all three methods in the app snapshot. Verification Round 1, lines 63–70, records two successful Test calls and model choices. Those show use of existing logins. The helper test at `external-pi-auth-bridge.test.mjs:119–145` checks a pretend extension and Anthropic. Neither establishes that the new Mac bridge offers sign-in for all three. Record only the offered methods for `xai2`, `xai-i2o` and `cursor` from the planned Mac snapshot. No new login or model call is needed.

**I1-8 · low · 2, 4 — A failed replacement says the provider is disconnected.** `provider-login-dialog.tsx:39–44,191–192` titles every failure “not connected” even when the supervisor says the earlier login is unchanged (`external-pi-runtime-supervisor.ts:118–121`). Sudhir could mistake a failed change for a lost login. Use “Sign-in failed” as the heading and keep the explanation.

Verdict: REVISE

### Response to Implementation Audit Round 1 (builder, 27 Dec 2026)

- **I1-1 Accepted.** `recordedModels` returns the last answer's model and, apart, the model chosen before it; the second counts only when
  pi's `get_state` reports `model.api` `pi-virtual`, both on opening and on replacement. New driver test with your case (chosen A,
  answered by B, B logged out, default A): marked unavailable, nothing sent.
- **I1-2 Accepted.** Credential rejections (401, invalid or incorrect key, unauthorized) and failed renewals get a fixed sentence and
  no detail. 403 keeps its text on purpose: xAI, among others, uses it for "no credit left", which Sudhir needs to read.
- **I1-3 Accepted.** The first Connect starts from `loadEffectiveModelSettingsForWorkspace` in per-repository mode.
- **I1-4 Accepted.** Test and log-in changes now touch only the provider's test field, in the cache and in the state on screen. One
  window test covers I1-3 and I1-4.
- **I1-5 Accepted.** Only a typed `/model` is cleared. The log-out window test now uses a draft that starts with `/tmp/…`.
- **I1-6 Accepted.** The test sends to a local server and the no-error assertion is back as it was.
- **I1-7 Accepted.** The three methods are listed in Verification Round 2.
- **I1-8 Accepted.** "<provider>: sign-in failed".
- Found by the builder on the way: the pick by price compared nothing when no model has a price, so it was arbitrary; it now takes the first.

## Implementation Audit Round 2

Sudhir should be able to change and test the intended login without exposing credentials or losing thread choices, drafts or repository settings.
This round checks the eight fixes on the implementation. The Windows default remains Sudhir's decision. Installation, records and the guide remain for deployment review.

Implementation critic · gpt-6.3-astra, xhigh per the brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`. I checked the changed code and Verification Round 2. I ran the 11 formatter test cases in memory, repeated the synthetic driver and store checks and ran `git diff --check HEAD`. The builder supplied the suite and Mac snapshot results. I used no live credentials, provider connections or Windows access.

### Round 1 findings

- **I1-1 · Closed.** The built driver blocked physical fallback A after B's reply on open and replacement. It accepted the same selection when reported as virtual (`pi-rpc-driver.ts:182,737,813–817,1124–1154,1504–1506`, `login-change.test.mjs:169–188`).
- **I1-2 · Open · high · 7.** The new rules suppress 401, explicit invalid-key errors and failed renewals. I agree that a 403 can mean exhausted credit. I disagree with passing through the body. In `user-facing-errors.ts:29–37,90–100`, a 403 saying an API key was forbidden showed my harmless echo marker in the headline. A longer 403 saying a key was revoked kept it in the detail. Both reach the composer (`composer-surface.tsx:218–219`). Preserve the distinction with fixed wording for credit or quota, and fixed access-denied wording for other 403 responses. Omit the raw detail in both cases.
- **I1-3 · Closed.** First Connect uses effective repository settings (`app-store.ts:792–821`). My intercepted write kept the local selection and added only the new provider.
- **I1-4 · Closed.** Test updates the cache and displayed provider independently (`app-store.ts:704–716`). My probe retained the repository default and enabled list. The window case checks both fixes (`provider-settings.spec.ts:634–667`).
- **I1-5 · Closed.** The picker clears the `/model` command and preserves path drafts (`app-store-composer.ts:444`, `provider-settings.spec.ts:690–715`).
- **I1-6 · Closed.** The revised case directs the model to loopback and checks for an empty error again (`new-thread-composer.spec.ts:212–217,243–263`).
- **I1-7 · Closed.** Verification Round 2, lines 101–107, records the Mac subscription methods for `xai2` and `xai-i2o` and key entry for Cursor.
- **I1-8 · Closed.** The heading now reports the failed attempt without claiming the existing login is disconnected (`provider-login-dialog.tsx:39–44`).

The price change in `pi-auth-helper.ts:222–235` kept the first unpriced candidate in my probe. It also selected the cheaper priced model, preferred physical `auto`, excluded virtual `auto` and returned no model for an empty list.

### New finding

**I2-1 · low · 4 — A retry delay can be mistaken for a login rejection.** The new `\b401\b` rule in `user-facing-errors.ts:34–36` matches any standalone 401 in a thread error. I passed “429: Rate limit reached. Please try again in 401 seconds.” to the formatter. It directed Sudhir to Change Auth and discarded the wait time. Match numeric codes in the HTTP status position, including Pi's parenthesized status format. Keep the explicit authentication phrases.

Verdict: REVISE

### Response to Implementation Audit Round 2 (builder, 27 Dec 2026)

- **I1-2 Accepted.** 403 gets a fixed sentence for credit, quota, balance, billing, spending or limit, and another for every other
  refusal; no detail in either case. Your two examples and a credit example are in the unit test.
- **I2-1 Accepted.** The number counts only in the status position; your "try again in 401 seconds" is in the unit test and keeps its text.

## Implementation Audit Round 3

Sudhir should be able to change and test a login privately while keeping the intended model, drafts and active replies. The app must distinguish a rejected login from exhausted credit and a retry delay.
This round covers the two remaining implementation findings. The Windows default remains Sudhir's separate decision. The switch, installations, records and guide remain for deployment review.

Implementation critic · gpt-6.3-astra, xhigh per the round brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`.

- **I1-2 · Closed · 7.** `user-facing-errors.ts:31–49,103–107` uses fixed wording for refused access, exhausted credit and failed renewals. I repeated the short and long 403 cases with a harmless marker. Neither headline nor detail exposed it. The credit case kept its distinct explanation. The 401 and renewal cases also kept the marker private.
- **I2-1 · Closed · 4.** The status pattern at `user-facing-errors.ts:13–14,37` leaves the 429 response with a 401-second wait intact. I verified both the retry text and the provider status formats covered by the change.

All 12 formatter cases passed in memory, including the new assertions in `user-facing-errors.test.mjs:54–74`. `git diff --check HEAD` passed. The builder reports a clean type check and 68 unit tests passed in Verification Round 3.

The full window run had 83 passes, 9 skips and one failure in `mentions-diff.spec.ts:14`. The case then passed six times on this code and six times on the earlier code. I checked the timing change at `mentions-diff.spec.ts:46–54`. It lets the app place the cursor after the mention (`use-mention-menu.tsx:94–100`) before the test selects the text. The assertions are unchanged. The builder reran that file four times after the adjustment and all eight tests passed. I found no new implementation defect.

Verdict: PASS

## Decision-model check 2

Stage: implementation, after the PASS of round 3. State: `provider_auth_change_check_2.json`. Model: liquid/d1-ultra-20261015. Call id:
gen-dec-1798379822-HKVXot0PBq5F5h7zoXkl. Probability of a problem: criteria not met 0.62, scope breached 0.17, scope missing 0.55.
Cost: $0.0002. **Two flags.** Fair in part: the record did not show which sign-ins the Windows set offers (criterion 3), left out one
unit test file (9), and did not say which check proves which criterion. Added as Verification Round 4; no code changed. The Windows
default model stays open for Sudhir.

## Implementation Audit Round 4

Sudhir should be able to change and test a login privately while keeping the intended model, drafts and active replies. This round checks the evidence added after round 3. No code changed.

Implementation critic · gpt-6.3-astra, xhigh per the brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`.

- **Evidence confirmed.** “Which check proves which criterion” matches the tests and recorded results. The staged Windows check covers the sign-in methods for both xAI extensions and key entry for Cursor. It used made-up logins. The builder’s two passing functional smoke tests bring the unit and helper count to 83 (68 + 13 + 2). The 87 driver tests and 8 Rust tests are separate. The window record retains the one timing failure and the eight passing cases on rerun.
- **One decision remains.** Meta no longer offers the Windows default model. Sudhir chooses its replacement, then the short reply check in criterion 8 can run with that model. Nothing else is open for criteria 1–9. Criteria 10–12 remain for the deployment audit.

I reviewed the record without using live logins or contacting providers. No new findings.

Verdict: PASS

## Decision-model check 3

Stage: implementation, after the PASS of round 4. State: `provider_auth_change_check_3.json`. Model: liquid/d1-ultra-20261015. Call id:
gen-dec-1798379950-a5qjTyAJp6YJZXICOKrE. Probability of a problem: criteria not met 0.41, scope breached 0.16, scope missing 0.45.
Cost: $0.0002. No flag (0.5 or more). What keeps it from being lower is the one open part of criterion 8, the reply from Sudhir's Windows
default model, which waits for his choice.

## Deployment Verification Audit Round 1

Sudhir should find the same threads on both machines and know what to expect when checking or changing a login. The records should let him keep this setup or go back.

Deployment critic · gpt-6.3-astra, xhigh per the brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`.

### Installation and rollback · 10

- I verified `HEAD`, `origin/main` and all four successful jobs in run `52119293175` point to `1061091`. The installed Mac backend matches the full SHA-256 in `install.out:12`. Both the installed and retained Mac apps passed strict signature verification with Alamelu Pi Local Code Signing and hardened runtime.
- The three Mac file hashes match the recorded marks. The builder reports the same 274 threads, 5 archived and 12 folders before and after. `switch.sh:11–19` and `switch.out:1–6` show 27 unchanged files and the existing Node 22 retained. `install.sh:7–12` and `install.out:1–3,12–14` show the installer checksum passed, exit 0 and unchanged thread and window files. The embedded Windows check matches `winbackend.mjs`, which uses private app data. I found no evidence of an unintended change to protected data.
- Both old apps were kept. The Windows runbook at lines 26–32 restores the saved relative link in the original bin directory and the old adapter folder. Neither rollback requires replacing history. I did not run a rollback, contact a provider or use the Windows relay.
- The Windows window count and kit copies, Sudhir’s Windows default model choice and the records commit remain the agreed follow-ups.

### Findings

**D1-1 · medium · 11 — The rebuild checklist still tells the reader to preserve different adapter versions.** All 32 Mac kit files match their manifest and the repository. That includes `REBUILD-PROTECTION.md:75–78`, which still treats WSL 0.3.6 as current. Lines 19 and 91–104 direct the reader towards patching a stock candidate, including 0.5.3. Following those instructions on reinstall could undo Sudhir’s stock adapter choice. Mark 0.3.6 as historical and make the stock path explicit for both machines. After the stock `--baseline` check, skip patching and continue with the runtime checks. Reserve patch steps for recovery of a previously patched setup.

**D1-2 · low · 12 — The first Windows xAI result contradicts the test table.** `provider_login_guide.html:23,38` predicts success on both machines. Line 44 and the installation record at lines 174–177 correctly say Windows rejected the i2o login. Put the Windows exception in the Test row or move the Windows instruction before the table so Sudhir knows which result to expect on the first click.

**D1-3 · low · 12 — The guide promises the cheapest model.** `provider_login_guide.html:54` omits the preference for Sudhir’s own list in `pi-auth-helper.ts:228–235`. A cheaper model outside that list can be skipped. Say that after the default and `auto`, Test prefers his listed models and chooses by available price within that pool, falling back to the wider list if none of his are available.

**D1-4 · low · 12 — The guide describes every configured login as saved in pi.** `provider_login_guide.html:27,37` leads Sudhir to expect Change Auth and Log out for every configured row. `settings-utils.tsx:204–239` and `provider-settings.spec.ts:247–248,311–312` show that environment and external rows can have Test and Connect instead. Limit the saved labels and buttons to logins saved in pi and mention the external labels briefly.

Verdict: REVISE

### Response to Deployment Verification Audit Round 1 (builder, Opus 5.6)

- **D1-1 Accepted.** `REBUILD-PROTECTION.md` now has "Adapter after a reinstall: stock, no patch" for both machines: the stock check, then the
  runtime gates. Everything about patching sits under "Recovery only: going back to a patched adapter", used only on Sudhir's word. The table
  row names the stock check. Mac kit synced again; its protection test and the wiring test pass.
- **D1-2 Accepted.** The Windows sign-in now comes before the table, and the Test row says when Windows shows "working".
- **D1-3 Accepted.** The guide says "first among the models you added for that provider yourself".
- **D1-4 Accepted.** The guide limits Change Auth to logins saved in pi and says what outside keys show and which buttons they have.

## Deployment Verification Audit Round 2

Sudhir should know which login result to expect on each machine and be able to reinstall the stock adapter without reviving old patches. I checked the four corrections and the refreshed Mac kit.

Deployment critic · gpt-6.3-astra, xhigh per the brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`.

- **D1-1 · Closed · 11.** `REBUILD-PROTECTION.md:19,53–74,95–96` directs both machines through the stock 0.5.3 check and runtime gates. The old WSL version is historical. Patch steps apply only if Sudhir asks to restore a patched setup. I verified all 32 Mac kit files against the manifest and repository, including the revised checklist.
- **D1-2 · Closed · 12.** `provider_login_guide.html:34–41` explains the Windows xAI rejection before the table and makes success conditional on signing in there. Cursor is already working.
- **D1-3 · Closed · 12.** Line 54 gives the default and Cursor auto priority, then explains the preference for models Sudhir added when comparing prices.
- **D1-4 · Closed · 12.** Lines 27 and 40 distinguish logins saved in pi from external keys and identify the external labels and unavailable buttons.

The guide’s HTML is balanced and the four action rows each have two cells. `git diff --check` passed. I found no new issues. The five tracked changes and one untracked guide match the six files proposed for the records commit. The commit and push follow this review.

This verdict covers criteria 10–12 except the Windows window check against six threads and four folders and the two maintenance kit copies on Windows and WSL. Those await round 3. I did not use the relay or contact a provider.

Verdict: PASS

## Deployment Verification Audit Round 3

Sudhir should find his existing threads and folders when the installed Windows app opens. Both maintenance kits should match the committed files.

Deployment critic · gpt-6.3-astra, xhigh per the brief · Codex session `01a2b77c-915e-7813-8a09-0f070eaeb4fe`. I reviewed the new local evidence without using the relay or contacting a provider.

- **10 · Closed.** `out.alpi179838288324406:1–7` identifies the installed executable and its responding “Alamelu Pi” window. The before and after counts in `out.alpi179838102217006:2` and `out.alpi179838285829239:5` agree on 6 threads, 0 archived, 4 folders and list mark `48f30aa396ea`. The count comes from the app’s catalogue. Its only differences were workspace and worktree timestamps. The other 26 protected files matched their original hashes (`finish.sh:9–27`, `out.alpi179838288324406:14–19`).
- **11 · Closed.** I verified that `origin/main` contains the six agreed files in `06e40d3`. The archive hash matches `finish.sh:3`, and all 32 files match both the manifest and that commit. The laptop verified both destinations after copying, with zero mismatches, and the WSL stock 0.5.3 check passed (`out.alpi179838288324406:20–24`).
- **Laptop changes.** The login, settings and model hashes stayed the same through the builder’s xAI check. The seven items moved to Trash match the staging and test paths listed beforehand, and pi still reported 1.9.0 (`out.alpi17983829104552:1–8,26–36`, `out.alpi17983829502871:1–8`). I found no unintended change to the app, its runtime or Sudhir’s data.

No new findings. The short reply under criterion 8 still awaits Sudhir’s choice of Windows default model and falls outside this verdict.

Verdict: PASS

## Windows default model: review before the change

Sudhir chose `xai-i2o/grok-4.6` as the Windows default. Only the default provider and model should change. Criterion 8 still needs one short reply using that default.

I checked `setdefault.sh` with `bash -n` and tested the relevant pi 1.9.0 methods in memory with invented settings. I did not run the script, inspect any login, use the relay or contact a provider. The dated backup on line 6 gives a way back. The test on line 20 correctly omits a model override.

**W1-1 · high · 8 — The script can save and print unrelated settings.** Lines 9–17 rely on the two-field setter but only print the resulting differences. In pi 1.9.0, `settings-manager.js:462–485,567–572` also migrates the entire file. A current-format fixture changed only the requested pair. With legacy fields, the same call removed `queueMode`, added `steeringMode` and rewrote `retry`. The diff would send every changed value to the relay and the script would proceed. Use pi’s existing `FileSettingsStorage.withLock` (lines 150–177) to check the expected file and change just the two fields in the original JSON. Keep the backup. Verify the result equals the original plus that pair before starting pi. Stop on mismatch and report only the approved pair and a pass/fail result. On rollback verify the restore before claiming success.

**W1-2 · medium · 8 — The reply check can finish successfully without a reply from the chosen default.** Lines 20–31 echo the command status and print up to 60 characters of arbitrary reply text. A timeout, empty output or another model can still leave the final move reporting success. Keep the single call. Require a successful exit and a completed, nonempty assistant reply from the exact provider and model. Print the identifiers and outcome only, and preserve failure through cleanup. A failed reply check alone need not undo Sudhir’s choice.

Verdict: REVISE

### Response to the review of the Windows default model (builder, Opus 5.6)

- **W1-1 Accepted.** `setdefault.sh` changes the two fields in the original JSON inside pi's `FileSettingsStorage.withLock`, after checking the file's mark
  inside the lock; then compares the result with the backup plus the pair; prints only the pair and PASS or FAIL; a restore is compared before it is
  reported. Tried on made-up settings with old-style fields: only the two values changed (the JSON layout became pi's own); with a wrong mark nothing was written.
- **W1-2 Accepted.** One call; PASS needs exit 0 and a completed, non-empty reply from exactly `xai-i2o/grok-4.6`; the text is not printed; the result
  survives the clean-up. A failed reply does not undo the setting.

## Windows default model: review before the change, round 2

Sudhir approved changing only the Windows default provider and model. I checked the revised script with `bash -n` and exercised the changed logic with synthetic data and simulated file operations. I did not run it on the laptop.

**W1-1 · high · 8 · Open — A rejected write still restores a stale backup.** The normal path now preserves legacy fields and prints only the approved pair. But if the locked check at `setdefault.sh:14–16` rejects a changed file, lines 22–24 copy the backup over it anyway. I simulated a backup with thinking level high and a current file with low. The JavaScript refused to write, then the shell invoked the copy from backup to live settings. That would undo the unrelated change. Distinguish failure before any write from a failed write or verification. Exit without restoring when the check refuses the file or the lock cannot be acquired. Keep the verified restore for this script’s own failed change. Check this case through the shell fallback too.

**W1-2 · Closed · 8.** Lines 26–40 keep the single default-model call and carry its checked result through cleanup. With synthetic messages the checker accepted the expected completed reply and rejected empty text, another model, a timeout and an error ending. It printed no reply text.

Verdict: REVISE

### Response to round 2 (builder, Opus 5.6)

- **W1-1 Accepted.** The writer now ends with 3 when it refuses the file or can't get pi's lock, before anything is written; the shell then restores
  nothing. Only a failed own write or check restores the backup. Tried through the shell on made-up files: all good; file changed meanwhile (the
  other change stays); lock held (nothing written); own check failing (restored); no reply (setting stays, script fails).

## Windows default model: review before the change, round 3

**W1-1 · Closed · 8.** I checked `setdefault.sh:14–35` with `bash -n` and tested the revised writer and shell fallback with simulated storage. A changed file and an unavailable lock both produced writer status 3. The shell stopped without copying the backup in either case. Simulated write and verification failures both took the verified restore path. The successful case preserved the other settings and skipped the restore.

W1-2 remains closed. This verdict covers the script before use. I did not touch Windows or contact a provider. The live reply from `xai-i2o/grok-4.6` still needs to be verified.

Verdict: PASS
