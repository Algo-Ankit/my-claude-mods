# my-claude-mods

Mods for [Claude Code](https://claude.com/claude-code) that make it cheaper and clearer to use.

**Rule for every mod here: it costs zero tokens.** No model calls and nothing added to your prompts. A mod runs inside Claude Code itself, and the model never sees it.

## Mods

| Mod | Version | What it does |
| --- | --- | --- |
| [cache-pulse](mods/cache-pulse) | 0.3.0 | One status line showing whether your prompt cache is 🔥 HOT / 🌤 WARM / 🧊 COLD, the time until it expires, what your next message will cost, and when a handover to a new session pays off. |

## Install

At the Claude Code prompt (replace `cache-pulse` with any mod above):

```
/plugin install cache-pulse --marketplace Algo-Ankit/my-claude-mods
```

Answer `y` to add the marketplace, then press Enter for the user scope. The mod is active right away and in every session after. You install each mod once.

From a shell instead:

```
claude plugin install cache-pulse --marketplace Algo-Ankit/my-claude-mods
```

### Install from a local clone

If you keep this repo on your machine, Claude Code reads the mods straight from your folder: no download and no second copy.

```
git clone https://github.com/Algo-Ankit/my-claude-mods.git
claude plugin marketplace add <path-to>/my-claude-mods
claude plugin install cache-pulse@algo-ankit-mods --scope user
```

After editing a mod in the folder, run `/reload-plugins`.

## Manage mods

| To… | Run |
| --- | --- |
| Turn a mod off | `claude plugin disable <mod>` |
| Turn it back on | `claude plugin enable <mod>` |
| Toggle from a menu | `/plugin` inside Claude Code |
| Apply changes to the running session | `/reload-plugins` |
| Update to the latest version | `claude plugin update <mod>` |
| See what's installed | `claude plugin list` |
| Remove a mod | `claude plugin uninstall <mod>` |

## Mods, plugins and MCP

- A **plugin** is the package Claude Code installs. It can hold skills, slash commands, MCP servers, or mod code.
- A **mod** is a plugin whose code runs inside Claude Code and changes what it shows or does. The model never sees it, so it costs no tokens.
- An **MCP server** is a separate program that gives the model new tools to call. Its tool descriptions sit in the model's context, so it does cost tokens.

## Layout

```
.claude-plugin/marketplace.json        lists every mod, so Claude Code can install them
mods/<mod>/
  .claude-plugin/plugin.json           name, version, description
  hooks/hooks.json                     points at the code
  hooks/register.tsx                   the code: hooks on Claude Code's events
  tests/<mod>.test.ts                  tests, run with `claude plugin test`
  README.md                            what it does, install, settings, changelog
docs/mod-readme-template.md            the README every new mod starts from
```

## Adding a mod

1. Create `mods/<mod>/` with the files above. The `name` in `plugin.json` is the name people install by.
2. Write `mods/<mod>/README.md` from [docs/mod-readme-template.md](docs/mod-readme-template.md).
3. Add the mod to `.claude-plugin/marketplace.json`:
   ```json
   { "name": "<mod>", "source": "./mods/<mod>", "description": "<one line>" }
   ```
4. Add a row to the **Mods** table above.
5. Check it:
   ```
   claude plugin validate mods/<mod>
   claude plugin test mods/<mod>
   ```
6. Commit, push, and install it once: `claude plugin install <mod>@algo-ankit-mods --scope user`.

When a mod changes, bump `version` in its `plugin.json`, add a changelog line in its README, and update its version in the table above.
