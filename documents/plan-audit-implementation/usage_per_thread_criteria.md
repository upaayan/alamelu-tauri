# Usage, cost and context per thread, and the leftover pi: criteria

Written 27 Dec 2026. Status: **agreed by Sudhir, 27 Dec 2026** ("I am fine but you need her PASS also"). Astra's review of this list: round 1 REVISE,
round 2 PASS, see `usage_per_thread_audit.md`. Critic: gpt-6.3-astra at xhigh, through plain `codex exec` ("the critic ( in this case Astra ) must review everything").

## His words

- "Usage and cost per thread. Show tokens, estimated cost and how full the context is, using data Pi already provides. This would help me
  compare models and decide when to start a new thread."
- On flat plans: Z.ai, OpenCode Go and Cursor count as plans (27 Dec 2026).
- On the leftover pi ("shall I put the small fix in the next round?"): "yes".
- "All our changes must go through debate-loop which means that the critic ( in this case Astra ) must review everything."

## What he agreed to, as it was put to him

- One quiet line at the message box shows how full the context is, total tokens and estimated cost.
- A click shows the details, with one row per model so you can compare them.
- Cost is marked as a list-price estimate, or "covered by your plan" on subscriptions and flat plans.
- Where pi has no price, it says "no price", never $0. That is the case for Moonshot, for example.
- The numbers match pi's own and update after each reply, with no extra model calls.
- Your threads aren't changed, and both machines get the same build.

## What was measured first

- pi answers `get_session_stats` with tokens, cost and context for the open thread. Context is blank right after a compaction, until the next reply.
- In his 12,506 saved pi threads, pi has a price for the xAI, OpenAI, DeepSeek, Anthropic, OpenRouter, Meta and Google replies, and none for Cursor,
  OpenCode Go, Moonshot and 21 of 22 Z.ai replies. A plain "$0.00" there would be wrong.
- Killing the Mac app (not quitting it) with a thread open leaves its backend and pi running. The backend ends only on a "shutdown" message, not when
  its input closes. It was so before the login work too.

## Plan criteria

- **P1.** Every implementation criterion maps to a named change and a named check.
- **P2.** The plan holds nothing the criteria do not ask for.

## Implementation criteria

Evidence goes in Verification Round N of `usage_per_thread_implementation.md`, with real output. Tests use made-up providers and a private folder
unless a line says "real". No criterion needs a paid call.

1. **One quiet line at the message box** of an open thread: context used (percent and tokens of the window), total tokens, cost.
   Check: a window test with a made-up provider and known numbers.
2. **A click opens the details:** input, output, cache read and cache write, and one row per model used in the thread with its replies, tokens and
   cost. What pi doesn't tie to a model (tools and summaries) gets its own row, as in pi's own split. Only replies count as replies.
   Check: a window test with a thread that used two models and has a summary.
3. **The cost is honest,** decided per row in this order: a subscription or flat plan says "covered by your plan"; else, where pi has no price,
   "no price", never "$0"; else an amount marked as an estimate at list price. In a mixed thread the amount on the line covers only the priced part
   that no plan covers, and the other parts are named beside it. Check: one case of each, and a mix that includes a covered reply with a recorded price.
4. **The context figure is honest.** Right after a compaction it says it is known after the next reply. Check: a compaction in a test thread.
5. **The numbers are pi's.** Tokens and recorded cost of all rows together, tools and summaries included, equal pi's own `get_session_stats` for the
   same thread. This is about pi's recorded cost; the amount shown as an estimate follows criterion 3.
   Check: the mixed example of Astra's C1-1 with made-up entries; and, real, reading only, five of his saved threads, copied to a private folder first.
6. **It updates** after each reply, a compaction, a model change and a restart of the app, and makes no model call for it.
   Check: window tests; the thread driver's list of requests to pi.
7. **Nothing else changes:** no new files in pi's folder and no change to threads. Check: folder comparison before and after. The time to open a copy
   of his longest thread (real, reading only) is recorded beside it as information, not as a pass mark.
8. **No leftover pi.** When the app is killed or crashes with a thread open, its backend and pi end by themselves, and pi still gets its time to save
   a login it is renewing. A normal quit works as before. Check: the built app killed with a thread open, the quit tests, and the closing test of the
   login round.
9. **Existing tests still pass:** `pnpm run verify:upgrade`, the unit tests and the core window tests, once on the final code.
10. **Installed on both machines** from the same commit, with the same threads as before, and the line shows on both. The Mac keeps its signature.
11. **Records updated:** `REBUILD-PROTECTION.md`, the repo-memory card on Alamelu Pi's versions, and a short part "Usage per thread" for Sudhir in
    his existing guide: what to try and what was chosen for him ("In these things, it may be nice to create a small guide for me at the end so that
    I know what to test and ask for changes if I disagree"). Committed and pushed to `main`, only this task's files.

## Not in this round

Totals across threads, budgets and alerts, presets, continuing after a failure, duplicate and export.

## Owner changes

None yet.
