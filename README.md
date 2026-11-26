# my-claude-mods

Mods for [Claude Code](https://claude.com/claude-code) that make it cheaper and clearer to use. Every mod here is built to cost **zero tokens**: no model calls and nothing added to your prompts.

| Mod | What it does |
| --- | --- |
| [cache-pulse](mods/cache-pulse) | One status line showing whether your prompt cache is 🔥 HOT / 🌤 WARM / 🧊 COLD, a countdown to expiry, what your next message will cost, and when a handover to a new session pays off. |

## Install

At the Claude Code prompt:

```
/plugin install cache-pulse --marketplace Algo-Ankit/my-claude-mods
```

Answer `y` to add the marketplace, then press Enter for the user scope. It is active right away and in every session after.

From a shell instead:

```
claude plugin install cache-pulse --marketplace Algo-Ankit/my-claude-mods
```

## Turn a mod on or off

```
claude plugin disable cache-pulse
claude plugin enable cache-pulse
```

Or type `/plugin` in Claude Code and toggle it in the menu. Run `/reload-plugins` to apply a change to the running session.

## Update or uninstall

```
claude plugin update cache-pulse
claude plugin uninstall cache-pulse
```

## Layout

```
.claude-plugin/marketplace.json   lists the mods so Claude Code can install them
mods/<mod>/.claude-plugin/plugin.json   the mod's name, version and description
mods/<mod>/hooks/hooks.json        points at the mod's code
mods/<mod>/hooks/register.tsx      the code: hooks on Claude Code's events
```

Check a mod before pushing: `claude plugin validate mods/<mod>`.
