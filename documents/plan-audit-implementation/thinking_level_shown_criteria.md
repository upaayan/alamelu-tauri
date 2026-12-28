# Thinking level as pi has it: criteria

28 Dec 2026. Critic: gpt-6.3-astra, xhigh, plain `codex exec`. No separate plan: two small faults. Status: agreed by Sudhir on 28 Dec.

## His words

Put to him on 27 Dec: "Two small faults with thinking levels: may I fix both? After you pick another model by hand, the app can show the old level while pi uses a different one. Changing the level by hand in an open thread clears a
message you have started." 28 Dec: "then we start on 2 and 3. Same debate-loop, same critic, same process."

## What was measured (27 Dec, private folder, nothing sent)

- pi picks a level of its own when the model changes and doesn't say so in its answer to `set_model`; `get_state` has it. A thread at "low" went to pi's default "high" while the app went on showing "low".
- pi accepts any level and uses a supported one instead (higher ones first): "xhigh" on a model without it became "high"; the app showed "xhigh".
- `finishComposerCommand` clears the message box after a level was picked in an open thread. The model picker keeps the message since the presets round, except a typed `/model` command.

## Criteria

1. **The app shows the level that pi has** at the message box: after another model is picked in an open thread, after a level is picked that the model doesn't have, and in a new thread started with a model or level of his choice. Check: driver test for all three, and
   a window test with a made-up provider, pi's own `get_state` beside it.
2. **pi's choice is left alone.** The app only reads it. pi's default model and level stay as they are. Check: pi's settings file before and after.
3. **Picking a level by hand in an open thread keeps a message he has started,** with its attachments; nothing is sent. A typed `/thinking` command is used up, as `/model` is. Check: window test.
4. **Presets work as before:** model, then the preset's level; the mark and "Save as preset" go by the level shown, and by the only level of a model that has just one. Check: the existing preset tests.
5. **Existing tests still pass:** `pnpm run check:tauri`, driver, unit and core window tests, once on the final code, together with the round "continue after a failure".
6. **Installed on both machines together with that round;** see its installation criterion. The guide's note "Good to know" on lost messages goes.

## Sudhir's answer

Asked on 28 Dec whether the same fix may cover two more places where the wrong level shows: after he picks a level the model doesn't have (he picks "medium" on DeepSeek Flash, pi uses "high", the app says "medium"), and in a new thread. His answer the same day to
all six questions of both rounds: "OK. Go ahead please".
