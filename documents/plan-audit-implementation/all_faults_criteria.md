# All faults in one go: criteria

28 Dec 2026, evening. On top of `80962a9` (app code `9201146`). Builder: Claude Opus 5.6 with four Opus helpers. Critic: gpt-6.3-astra, xhigh, plain `codex exec`.

## His words

- "fix the issue Astra has pointed out but first can you and Astra please find out all the issues at one time instead of piecemeal? Doing the same 2 hour exercise over and over again is not very helpful."
- On the list and the calls: "I do not agree with 2. Close is close. The rest (1,3,4) are fine. Please go ahead and fix the lot". And: "On attaching files, I agree with you, not Astra".

Call 1: repair the whole list in one go; the list itself is what is checked against. Call 2: closing the Mac window goes on ending the app. Call 3: archiving a thread ends its pi. Call 4: pi's open question stays when he leaves the thread. Attached files: pi gets the path.

## Criteria

1. **Every row of `documents/all_faults_20261228.html` (51) does what its last column says,** on both systems where it applies. Astra's 60 repairs (`all_faults_search/astra-repairs.md`) are the same rows cut finer; the table in the implementation record names for each row its repairs, the test or check and the result.
2. **How each is shown:** by the cheapest test that shows the fault on the old code and its absence on the new: driver or unit test, else window test, else the packaged app (links, Remove, notifications, quit). What can only be seen on Windows is checked on the laptop, or named as not checked.
3. **His own data:** no thread, text, login or setting is lost by the update. The six thread files on the laptop that note the wrong folder are corrected only where the app's own list says which folder is right, with the app closed, copies kept, all other lines unchanged, and pi's own count of messages compared before and after.
4. **Nothing else changes:** closing the window ends the app; worktrees and the tree stay off; presets, continue-after-failure, usage line and logins work as this afternoon. Check: all driver, unit and window tests and `check:tauri` once on the final code.
5. **Installed on both machines from one commit,** the version before kept on each, marks before and after compared.
6. **Records:** `REBUILD-PROTECTION.md`, memory card, maintenance copies, the guide where something he sees works differently; committed and pushed.

Not in it (page, "Left out"): traffic to the window (measured on the laptop only), Excel cells, very old threads shown twice, and the claims that didn't hold.
