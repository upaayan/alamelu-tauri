# Two small old faults: criteria and plan

28 Dec 2026, evening. Critic: gpt-6.3-astra, xhigh, plain `codex exec`. On top of `5412039`.

## His words

Put to him: "1. An old fault at start-up. If you click a thread in the first second after opening the app, it can start pi twice for it. Your message may then come back into the box, unsent. The fix is small: the second click waits for the first. I recommend it. 2. A tiny old one from Astra. If you
type a `/model` command very fast and pi refuses it, only part of it may come back into the box. I'd fix it together with the first."

His answer: "Go ahead. I am back at home. So am in front of the windows laptop also. You can finish 1,2. I am pre-approving the criteria if you and Astra agree. If not, come back to me and we will discuss."

## What the code does today

1. `openSession` (`pi-rpc-driver.ts:163`) knows a thread only once pi has answered. A second call before that starts a second pi, whose record replaces the first one. Whatever was under way on the first is lost to the app. And a message sent before pi has answered doesn't wait for the opening at all (`app-store-composer.ts:635`): it is refused and comes back into the box.
2. A refused `/model` or `/thinking` takes the text back from the saved draft (`App.tsx`, submit handler). The box saves a third of a second after a change, so the saved draft is either an earlier piece ("/model") or, when pi takes longer than that to refuse, already empty: then nothing comes back.

## Criteria

1. **One pi per thread.** While a thread is being opened, every further request for it waits for that one and gets the same thread: one pi, one record. Meanwhile Send is off in that thread, as it already is until the models are loaded, and what he has written stays in the box. As soon as pi has the thread, or could not open it, Send is on again. If the opening fails, all who waited hear the reason, and the next click tries again. Check: driver test with a made-up client that counts (asked three times at once; then a
   failure and a new try); window test with the real pi: the thread is clicked again while the app is still opening it after a start, and Enter is pressed before pi has answered: the message stays in the box. Then it is sent: pi has started once for that thread, the message arrives once, the box is empty.
2. **A refused `/model` or `/thinking` comes back whole,** as he sent it, whether pi refuses at once or later. Only into the thread it was sent in, and only if the box is still empty; what he has typed since then stays. Check: window test with an unknown model, for a quick and a slow refusal, and with text typed meanwhile.
3. **Nothing else changes.** Check: `pnpm run check:tauri`, driver, unit and core window tests once on the final code.
4. **Installed on both machines from the same commit,** with the same checks as this afternoon; the version before stays as a copy on each. He is at the laptop; if the app is open there, he is asked to close it.
5. **Records:** `REBUILD-PROTECTION.md` (last verified release and one line on criterion 1), memory card (the commit), maintenance copies; committed and pushed, only this work's files. No change to the guide: there is nothing new to try.

## Plan

1. `pi-rpc-driver.ts`: a map of threads being opened. `openSession` returns the promise that is already there; it is removed when it ends, well or badly. The body stays as it is. The store tells the window which threads pi is still opening (`openingSessions`, one opening per thread there too), and the window holds Send there, with the switch that presets already use.
   (Two other ways were built first, on Astra's C1-1, and dropped. A message waiting in the store: the box is empty by then, so typing on or quitting could lose text (I1-1, I1-2). A message held in the box and sent by itself afterwards: seven more cases to get right (I2-1 to I2-7) for a wait of about a second.)
2. `app-store-composer.ts`, for these two commands only: when pi refuses, the store keeps the whole command, as he typed it, as the thread's saved text, unless there is newer text; the reason shows in that thread only. The window puts that back into an empty box, as it does now.
   (First planned in `App.tsx`. Tried and dropped: the text put back there differed from the saved text, so the box saved it a third of a second later, and that save clears the red line with the reason.)
