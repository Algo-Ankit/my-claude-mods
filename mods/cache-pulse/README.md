# cache-pulse

Know when your next Claude Code message is cheap and when it's expensive, and when to start a new session. cache-pulse keeps your prompt cache and what it's costing you on one dim line under the prompt.

```
🔥 HOT 47:12 · next ≈8.1k (cold ≈92k) · ctx 18% · msg 6/15 · last ≈12k · ⏳ hand over while warm (saves ≈85k)
```

**It costs zero tokens.** It never calls the model and adds nothing to your prompts. It only reads the token counts the API already sends back.

## Install

At the Claude Code prompt:

```
/plugin install cache-pulse --marketplace Algo-Ankit/my-claude-mods
```

Answer `y`, then press Enter for the user scope. The line appears after the model's next reply, and in every session after that.

## Why it matters

Every message you send re-sends the **whole conversation**. The API keeps a cache of it for a while:

| Cache | The old part of the chat costs | Lasts |
| --- | --- | --- |
| warm | 0.1× a normal input token | until it expires |
| cold (expired) | 1.25× (5-minute cache) or 2× (1-hour cache), to write it again | – |

So a message sent after the cache expires can cost 12–20× more than the same message a minute earlier, and a long chat makes every message more expensive. cache-pulse shows both.

## Reading the line

| Part | Meaning |
| --- | --- |
| 🔥 HOT / 🌤 WARM / 🧊 COLD | Whether the conversation is still cached. WARM is its last 25%. COLD means it expired, or the chat was compacted. |
| `47:12` | Time left before the cache expires, counted from when the last request was sent. Claude Code picks a 5-minute or 1-hour cache per session; the mod reads which one from the API. |
| `replying (cache refreshed)` | Shown instead of the countdown while Claude is replying. A request is out, so the cache is in use and can't expire. |
| `tool running` | Claude is busy but no request is out (e.g. a long test run). The countdown keeps going, because the cache **can** expire during a long tool. |
| `next ≈8.1k (cold ≈92k)` | What your next message costs now, and what it will cost once the cache is cold. |
| `ctx 18%` | How full the context window is. |
| `msg 6/15` | Messages you typed, out of your handover limit. Slash commands and background notices don't count. |
| `last ≈12k` | What your last message really cost, summed over every request it triggered (each tool call is one more). |
| advice | Blank when all is well, ⏳ when to plan a handover, 🔁 when to hand over now. |

Costs are in **normal-input-token equivalents**: cache read 0.1×, cache write 1.25× or 2×, output 5×. On a subscription, that's how fast you use your limit. They're estimates from the API's own counts, not a bill.

## The handover advisor

1. **Break-even.** A fresh session re-reads only the system prompt and a handover note, but switching costs something once. When switching pays for itself within 5 messages: 🔁 *handover pays off in N msgs*.
2. **Hand over while warm.** The handover message is itself a message: cheap while the cache is warm, a full rewrite after it expires. Near your limit it says how much handing over before expiry saves.
3. **Growth forecast.** How many messages until you reach your context limit, at this chat's pace.
4. **Heavy messages.** Flags a message that cost far more than your usual, often a big file read or tool output.
5. **Hard limits.** 30% of context or 15 typed messages always means 🔁 *handover now*.

## Commands and alerts

- **`/cache`** prints the full breakdown: cache state, the next message warm vs cold, your last message's cost, the advisor's reasoning, and this session's cache hit rate and savings. It's display-only, so it's never sent to the model.
- **Expiry popup**, once per cache window: 1 minute before a 5-minute cache expires, 5 minutes before a 1-hour one.

## Settings

Edit the constants at the top of [`hooks/register.tsx`](hooks/register.tsx), then run `/reload-plugins`:

| Constant | Default | What it does |
| --- | --- | --- |
| `HANDOVER_PCT` | 30 | Context % that always means hand over now |
| `HANDOVER_MSGS` | 15 | Typed messages that always mean hand over now |
| `SOON_MSGS` | 12 | Messages at which it starts suggesting a handover |
| `HORIZON` | 5 | Hand over if a fresh session pays back within this many messages |
| `WARM_FRACTION` | 0.25 | Last share of the cache's life shown as WARM |

## Turn it off or remove it

```
claude plugin disable cache-pulse     # off
claude plugin enable cache-pulse      # back on
claude plugin uninstall cache-pulse   # remove
```

## Troubleshooting

| You see | Do this |
| --- | --- |
| `⚪ cache: waiting for first reply` | Normal in a fresh session. Send a message. |
| Nothing at all | Run `claude plugin list` and check that cache-pulse is enabled, then `/reload-plugins`. |
| An extra ⚠ line naming cache-pulse | Left over from version 0.2.0. Run `/reload-plugins`, or start a new session. |

## Limits

- Costs are estimates from token counts; your bill or plan usage is the authority.
- The countdown starts when the mod sees a reply. A session resumed with `--resume` shows "waiting" until its next reply.
- Subagents have their own caches and are left out of the line on purpose.

## Tests

```
claude plugin test mods/cache-pulse
```

There are 12 tests: the line's text, hot/warm/cold and the countdown, cost figures checked against hand-worked examples, which messages count, subagents being ignored, the four handover cases, clearing an old version's line, and no countdown while Claude is replying.

## Changelog

- **0.3.1**: No countdown or expiry popup while Claude is replying. Says `tool running` when the cache can still expire mid-task.
- **0.3.0**: Draws in the status-line row instead of a notice, so there's no ⚠. Counts only messages you type. Clears the line an older version left behind. Adds tests.
- **0.2.0**: Handover advisor, expiry popup, last-message cost, session report in `/cache`.
- **0.1.0**: Cache state, countdown, next-message forecast.
