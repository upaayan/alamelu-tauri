# Provider authentication and the Windows pi upgrade: criteria

Written 27 Dec 2026. Status: **agreed by Sudhir, 27 Dec 2026** ("yes. i agree with your list. go ahead sweetheart"). Critic: gpt-6.3-astra at xhigh, through plain
`codex exec` (Sudhir, 27 Dec 2026: "use astra 6.3 xhigh as your critic in debate-loop ( codex exec )").

## His words

- "In Settings → Providers, a connected provider only lets us log out or manage its existing key, so I have to disconnect
  it before switching between a subscription and an API key. The app also doesn't restart running Pi sessions after I
  change authentication."
- "The app also marks a provider as connected whenever a credential is saved, even if that credential no longer works.
  This is misleading."
- "I would like to Connect if not connected and also "Change Auth" if the authentication has changed ( API keys or login
  changes ). This option should work the same way for all providers. I should be able to figure out ( if necessary by
  clicking a button ) that a connection is working or not."
- "Remember, we use pi auth for many things and I expect that frontend change will not break anything pi does."
- "Remember, Windows version is on WSL and you may need to upgrade pi first."
- On signing in to `xai2` and `xai-i2o` from the app: "So, this cannot be fixed?"
- "go ahead." (to: the Windows upgrade staged in a separate folder and then switched, the Mac authentication work, then
  the Windows app)

## Plan criteria

- **P1.** Every implementation criterion below maps to a named change and a named check.
- **P2.** The plan holds nothing that the criteria do not ask for.
- **P3.** The plan says how the Windows laptop goes back to the old pi if a check fails.

## Implementation criteria

Evidence goes in Verification Round N of `provider_auth_change_implementation.md`, with real command output. Tests use
made-up keys, a fake HOME and a fake model server unless a line says "real".

### The app, on Mac and Windows

1. **One main button per provider.** Connect when no login is saved, Change Auth when one is. Log out stays separate.
   Check: UI tests for subscription-only, key-only, both, and extension providers.
2. **Change Auth swaps directly,** subscription to key and back, with no log out first. If it is cancelled or fails, the
   old login stays. Check: a test each way, plus a cancel.
3. **`xai2`, `xai-i2o` and Cursor work the same way,** because the app loads the pi extensions that define them.
   Check: all three offer their sign-in on both machines.
4. **Honest status.** "Saved, not tested", "Working, tested <time>" or "Not working: <reason>". A saved login alone is
   never called connected, and changing a login resets it to "not tested". A Test button sends one tiny real message, and
   only when it is pressed. Check: a good key, a bad key and an over-limit key; then, real, one press on one subscription
   and one key.
5. **Running sessions pick up the change** at their next message, including a provider that is newly connected. A reply in
   progress is never cut off. Check: a thread with nothing sent yet, a used thread, and a thread in the middle of a reply.
6. **No silent model change.** If a thread's provider was logged out, the app says so and waits for a choice. The message
   does not go to another model. Check: a test that reproduces today's silent switch, then passes.
7. **pi is not harmed.** Every change goes through pi's own login code. Other providers' entries stay identical. No key or
   token appears in the app, its logs or these records. The app gives pi time to save a renewing login before closing it.
   Check: the login file compared before and after, and the 27 Dec closing test, which must now keep the new login.

### The Windows laptop

8. **pi 1.9.0, Cursor adapter 0.5.3 and Node 24 or later in WSL,** tested in a separate folder first, with the old set
   kept. Logins, settings and threads are unchanged, and the Node that other tools use is not replaced.
   Check: versions and a file comparison; then, real, one short reply from the default model, and one Cursor reply with a
   tool call and one compaction in a private test thread.

### Finish

9. **Existing tests still pass:** `pnpm run verify:upgrade`, the unit tests and the core UI tests, once on the final code.
10. **Installed on both machines** from the same commit. The app opens and shows the same threads as before.
    Check: version, thread count before and after, and the signature on the Mac.
11. **Records updated:** `REBUILD-PROTECTION.md`, `PI-UPGRADE-WINDOWS.md` and the repo-memory card on Pi versions.
    Committed and pushed to `main`, only this task's files.
12. **A small guide for Sudhir** (added by him on 27 Dec 2026, while the build was starting: "it may be nice to create a small
    guide for me at the end so that I know what to test and ask for changes if I disagree"). One page: what changed, what to
    click on each machine and what he should see, and the choices that were made for him, so he can disagree.
    Check: the guide exists, and every step in it was tried on the installed app.

## Not in this round

Usage and cost, presets, continue after a failure, duplicate and export. Each follows in its own debate-loop.

## Owner changes

- 27 Dec 2026: he added criterion 12, a small guide at the end ("In these things, it may be nice to create a small guide for me at
  the end so that I know what to test and ask for changes if I disagree.").
