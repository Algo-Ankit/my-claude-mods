# cache-pulse

A Claude Code mod that keeps your prompt cache, and what it is costing you, on one dim line in the status-line row under the prompt. It costs **zero tokens**: it never calls the model and adds nothing to your prompts. It only reads the token counts the API already returns.

```
🔥 HOT 47:12 · next ≈8.1k (cold ≈92k) · ctx 18% · msg 6/15 · last ≈12k · ⏳ hand over while warm (saves ≈85k)
```

## What each part means

| Part | Meaning |
| --- | --- |
| 🔥 HOT / 🌤 WARM / 🧊 COLD | Whether the conversation is still in the prompt cache. WARM is the last 25% of its life. COLD means it expired or the chat was compacted. |
| `47:12` | Time left before the cache expires. It uses the 5-minute or 1-hour lifetime the API reports, counted from when the last request was sent. |
| `next ≈8.1k (cold ≈92k)` | What your next message costs while the cache is warm, and what it costs once it is cold. |
| `ctx 18%` | How full the context window is. |
| `msg 6/15` | Messages you have sent, out of your handover limit. |
| `last ≈12k` | What your last message really cost, summed over every request it triggered. |
| advice | ✅ nothing shown, ⏳ plan a handover, or 🔁 hand over now. |

All costs are in **normal-input-token equivalents**: a cache read counts 0.1×, a cache write 1.25× (5 min) or 2× (1 h), output 5×. On a subscription this is how fast you use your limit. They are estimates from the API's own counts, not a bill.

## The advisor

- **Break-even.** Every message re-reads the whole chat. A fresh session re-reads only the system prompt and a handover note, but switching costs something once. When switching pays for itself within 5 messages, it says 🔁 hand over now.
- **Hand over while warm.** A handover message sent while the cache is warm is cheap. After expiry it pays the full rewrite, so near your limit it says how much you save by switching before expiry.
- **Growth forecast.** How many messages until you reach your context limit, at this chat's pace.
- **Heavy messages.** Flags a message that cost far more than your usual, often a big file read or tool output.
- **Hard limits.** 30% of context or 15 messages always means hand over now.

Type `/cache` for the full breakdown with the reasoning. It is display-only and is never sent to the model.

A popup also warns you shortly before the cache expires: 1 minute before for a 5-minute cache, 5 minutes before for a 1-hour cache.

## Settings

Edit the constants at the top of [`hooks/register.tsx`](hooks/register.tsx): `HANDOVER_PCT`, `HANDOVER_MSGS`, `SOON_MSGS`, `HORIZON`. Then run `/reload-plugins`.

## Tests

`claude plugin test mods/cache-pulse` runs 10 tests: the line's text, hot/warm/cold and the countdown, the cost figures against hand-worked examples, which messages count, subagents being ignored, and the handover advice.

## Install

```
/plugin install cache-pulse --marketplace Algo-Ankit/my-claude-mods
```
