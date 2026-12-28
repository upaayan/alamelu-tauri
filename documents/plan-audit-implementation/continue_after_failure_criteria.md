# Continue with another model after a failure: criteria

28 Dec 2026. Critic: gpt-6.3-astra, xhigh, plain `codex exec`. Status: agreed by Sudhir on 28 Dec; his answers are below the criteria.

## His words

First request: "Continue with another model after a failure. If a model hits a usage limit or an authentication error, the app could offer to continue the same conversation with a different model. It should ask before switching to anything
that charges per use." Earlier ruling: keys for Z.ai, OpenCode Go and Cursor count as flat plans; ask before any other key. 28 Dec: "then we start on 2 and 3. Same debate-loop, same critic, same process."

## What was put to him on 27 Dec

- It appears when a limit or your credit is used up, or a login fails. I would add "model at capacity".
- The failed reply gets "Continue with another model", with your presets first.
- One click switches the model and sends a short visible line, "Please carry on from where this stopped". The work done so far stays in the thread.
- It asks you first if the new model charges per use. Subscriptions, Z.ai, OpenCode Go and Cursor switch without asking.
- It never switches by itself, and offers nothing when the internet is down.

## What was measured first (only read)

- pi 1.9.0 has no command that repeats a failed step. It leaves a failed answer out of what the next model reads (`transform-messages.js`), and keeps his message and finished tool steps. So a short message is enough for the next model to go on.
- pi repeats passing faults (busy, dropped connections) by itself first; the app hears of a failure only when pi has given up.
- 1,044 failed replies in his threads (app and terminal). Roughly: 714 are the internet or a dropped connection, 125 a login, 50 "at capacity", 37 a used-up limit or credit, 118 something else.
- **181 of the 714 read "OAuth refresh failed for ...: fetch failed":** the renewal request got no answer. That is neither proof of an expired login nor of a dead line, but today the app says "Your ... login has expired" for all of them.
- **pi can refuse a message before it is in the thread** (no login for the provider). Then the next model would never see it, and "Please carry on" would make no sense to that model.

## Criteria

1. **When it is offered.** The last run of the open thread failed because a limit or credit is used up, a login failed, or the model is at capacity. Not for anything else: a renewal that got no answer ("fetch failed"), no internet, timeouts, a thread that is too long, a model that doesn't
   exist, a refusal by the model, his own Stop. Check: unit test on the real wordings from his threads (no ids or keys in them), one of each kind.
2. **What it offers.** Presets that can be used now, then any other connected model from the usual list. A preset that can't be used is grey with its reason, as at the message box. The model that failed is not offered on the account it failed on; the same model on another account is. After a failed login nothing on that account is offered. The same rules hold for presets and for the list. Check: window test for both kinds of failure.
3. **One click goes on.** The model is switched (a preset with its level), then "Please carry on from where this stopped." is sent and shows in the thread like any message of his. If pi definitely refused his message before taking it because the login was missing, that message is sent again instead, once: the app hands pi the same text and pictures. The finished work stays. A message or attachment waiting in the box
   stays there unsent. The check before a model switch runs as always; if it or pi refuses the switch, nothing is sent and the thread keeps its model. If pi has taken the model and only the level fails, nothing is sent and the app shows what pi
   has now. Check: window test with a made-up provider that fails with a limit: after the failure he types something and attaches a picture, then uses the offer; the second provider's server gets the earlier conversation and the short
   message once, and what he typed is still in the box. A second test: a message pi refused for lack of a login arrives at the second provider (a model that takes pictures) once, with its picture, and no "Please carry on".
4. **It asks before anything that may charge per use.** Every model whose provider isn't a subscription login or in `flat-plan-providers.json`: the question names the model and the provider; without a yes nothing is switched or sent. Check: window test, both answers.
5. **Never by itself.** Without his click nothing is switched or sent. It shows only in the thread that failed and stays while he types. It ends when he uses it, sends a message or picks another model himself, and is gone after an app restart. Check: window test.
6. **The login sentence:** a renewal that got no answer no longer reads "Your ... login has expired"; a login that really ended still does. Check: unit test on both wordings.
7. **pi's settings and other threads stay as they are.** Check: pi's settings and the other thread's file (in the app's own folder) before and after, in the same window test.
8. **Existing tests still pass:** as in the round "thinking level", once on the final code of both.
9. **Installed on both machines from the same commit,** same threads, logins and pi files as before; the Mac keeps its signature; nothing is sent in his threads. Nobody is near the laptop: every command there runs inside its own hard limit, no interactive
   shell, no restart of Windows or Linux, nothing done to the relay or its window; anything unclear stops the installation and is reported. The app version before stays on both machines, and no older copy is deleted. Check: as in the presets round.
10. **Records:** `REBUILD-PROTECTION.md`, memory card, maintenance copies, a short part in his guide; committed and pushed, only this work's files.

## Sudhir's answers (28 Dec)

Six questions were put to him, with "I recommend yes to all six". His answer: "OK. Go ahead please". So:

1. **Thinking level in two more places:** yes; see `thinking_level_shown_criteria.md`.
2. **A message pi definitely refused because the login was missing** (the next model has never seen it): the button sends his own message again, with its pictures, instead of "Please carry on".
3. **Accounts:** if a model fails on `xai`, the same model on `xai2` may be offered. After a failed login everything on that account is left out.
4. **How long the offer stays:** until he uses it, sends a message, or picks another model himself. It is gone after an app restart.
5. **The sentence "Your ... login has expired"** is corrected for a renewal that only got no answer. No offer appears in that case.
6. **Installation on the laptop:** the installer goes into the relay's S3 bucket and is removed afterwards, as on 27 Dec. Nothing else in AWS is touched, and the current app version stays as a backup.

He was also told: if a switch only half works, nothing is sent and the app shows what pi really has.

## Not in this round

Repeating with the same model on the same account, switching by itself, a fixed order of fallback models, continuing after other failures.

## Sudhir added (28 Dec, 16:42)

Told that the Windows installer had waited over five minutes for a free Mac machine at GitHub, and that "a small change to our build file would let the Windows build start without it": "Yes please". So:

11. **The Windows installer no longer waits for the Mac check.** Each native build waits only for the check on its own platform; both checks still run on every push, and a build whose own check fails still doesn't start. The guard test and `REBUILD-PROTECTION.md` say the same.
    Check: `actionlint`, the guard test, and the next real run on GitHub.
