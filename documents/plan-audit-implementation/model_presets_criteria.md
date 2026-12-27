# Model presets: criteria

Written 27 Dec 2026. Status: **agreed by Sudhir, 27 Dec 2026** ("yes, go ahead please", to the six points below). Astra's review of this list: see
`model_presets_audit.md`. Critic: gpt-6.3-astra at xhigh, through plain `codex exec`, as in the two rounds before ("All our changes must go through debate-loop which
means that the critic ( in this case Astra ) must review everything").

## His words

"Model presets. Save favourites with a model, account and thinking level, such as one for GPT and another for DeepSeek Flash or GLM Flash, and switch between
them in one click."

## What he agreed to, as it was put to him

1. "Save as preset" next to the model name keeps the model, account and thinking level under a name you choose.
2. Your presets sit next to the model name, in open threads and in the new-thread window. One click sets everything, and pi's default model stays as it is.
3. You can rename, reorder and delete them in Settings > Models.
4. A preset that can't be used is greyed out with the reason, and never switches to something else.
5. You can't switch in the middle of a reply, same as today.
6. Each machine keeps its own presets.

## What was measured first

- "Account" is the provider in pi: one login per provider. `xai`, `xai2` and `xai-i2o` are three providers, so a preset can name each of his seats.
- pi 1.9.0 changes only the open thread on `set_model` and `set_thinking_level` over RPC; it writes its own defaults only when asked with `persist`, which the app never does.
- pi sets a thinking level of its own when the model changes. So the model has to come first and the preset's level after it.
- pi accepts any thinking level and quietly uses another one that the model supports: "high" becomes "off" on a model without thinking, "xhigh" becomes "high" on one without it. pi knows each
  model's levels (`getSupportedThinkingLevels`); the app doesn't ask for them today.
- A model that is switched off in Settings > Models can be set, but the app then refuses to send. So a preset for such a model can't be used either.

## Plan criteria

- **P1.** Every implementation criterion maps to a named change and a named check.
- **P2.** The plan holds nothing the criteria do not ask for.

## Implementation criteria

Evidence goes in Verification Round N of `model_presets_implementation.md`, with real output. Tests use made-up providers and a private folder unless a line says
"real". No criterion needs a paid call.

1. **Save.** "Save as preset", next to the model name, stores the model, its provider (the account) and the thinking level shown there, under a name he types. A name is
   suggested; an empty name or one that exists is refused and says so. A level the model doesn't have is not saved: a model with only one level gets that one, otherwise it says to pick another level
   first. Works in an open thread and in the new-thread window. Check: window test in both places; unit test for the levels.
2. **One click.** The presets stand beside the model name in both places. A click sets provider, model and thinking level together, and the preset in use is marked. The written message
   stays and nothing is sent by the click. pi's default model and thinking level stay as they are. Check: window tests in both places: no request after the click, then the message is sent on purpose
   and the local model server shows which account, model and level it came with; pi's settings file before and after.
3. **Rename, reorder and delete** in Settings > Models. A rename to a name that exists is refused and says so. None of the three changes a thread. Check: window test.
4. **Honest when it can't be used.** The preset is greyed, names the reason, and a click does nothing: the provider is not connected; pi no longer offers the model; the model is switched
   off in Settings > Models; the model doesn't have the saved thinking level; the open thread is too long for the model. When the reason goes away it works again. The check that the model picker makes
   before a switch also runs for a preset, so whatever the greying misses is refused with the reason and nothing changes. Check: one case of each.
5. **Not in the middle of a reply,** as with the model picker. Check: window test with a reply held back.
6. **Kept by the app** on this machine, across a restart, and not in pi's files. A preset holds names only, never a login or key. Check: window test with a restart; pi's folder
   compared before and after.
7. **Existing tests still pass:** `pnpm run check:tauri`, the driver tests, the unit tests and the core window tests, once on the final code.
8. **Installed on both machines** from the same commit, with the same threads and the same pi files as before; on both, "Save as preset" shows beside the model name of a thread he already has.
   The Mac keeps its signature. No preset is made for him. Check: as in the usage round.
9. **Records updated:** `REBUILD-PROTECTION.md`, the repo-memory card on Alamelu Pi's versions, the maintenance kits, and a short part "Model presets" in
   his guide (what to try, what was chosen for him). Committed and pushed to `main`, only this task's files.

## Not in this round

Sharing presets between the Mac and Windows, presets per folder, keyboard shortcuts, continuing with another model after a failure, duplicate and export.

## Owner changes

None yet.
