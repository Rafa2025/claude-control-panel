# Claude Control Panel

A local web dashboard for seeing and managing your whole [Claude Code](https://claude.com/claude-code)
setup — skills, plugins, mods, themes, hooks, MCP servers, subagents and commands — instead of
digging through `~/.claude` by hand. Runs on localhost for a single user, natively or in a container.

> Built as a learning project. No auth, no cloud — it reads your user-level `~/.claude`
> config and shells out to the `claude` CLI, nothing else.

## Features

Four pages:

### Pipeline
- A diagram of the **session pipeline as stages**: what loads at session start (CLAUDE.md, skills, plugins, mods, MCP, subagents, commands) → User prompt → Clarify → Before tools → Permission → Execute → Review loop → Ask the user → Compact & end. Each stage shows the Claude Code events it covers, the hooks on them, and its **rules**; stages with nothing configured are dashed.
- Everything in the diagram is real config that Claude Code follows:
  - **Hooks** live in `~/.claude/settings.json`; Claude Code runs them on their events (e.g. a UserPromptSubmit hook's output is added to the prompt; a Stop hook can make Claude review once before finishing).
  - **Rules** live in a managed section of `~/.claude/CLAUDE.md` (between `<!-- ccp:pipeline -->` markers — the rest of the file is never touched), which Claude Code loads into every session. They cover behaviours that have no event, like clarifying first or asking before installing.
- **+** on a stage adds a hook (on one of its events) or a rule, with templates — including a clarify reminder and a review loop. The review loop reads the session transcript and blocks stopping (at most once) only after turns that edited files or ran commands, so chat replies and read-only research stop normally. Click a hook or rule to remove it. Every write shows the exact diff, saves a backup to `data/backups/`, and is refused if the file changed since the preview.
- **Test a hook** before saving: the hook editor's **Test** button runs the command once against a sample event for its type (editable JSON on stdin) and shows the exit code, stdout, stderr and what Claude Code would do with the result (block, add context, no effect…). It runs where the server runs — inside the container under Docker.
- **AI helper (conversation)**: describe how you work or what you want, and go back and forth with an advisor (a `claude` call per turn) until the pipeline is right. It asks clarifying questions when your goal is vague, proposes a complete plan, and revises it as you push back. It knows the stages. Plans can add/remove hooks, add/remove rules, install plugins/mods, disable plugins and install skills; everything is validated against your real setup and catalogs (the plugin behind your active theme is never offered for disabling). Only the latest plan is actionable, nothing changes until you apply a step (hooks: prefilled editor → diff → Save; installs/disables: confirm click), and the advisor is told which steps you applied. The setup is re-read every turn, so applied changes are real and show up in the diagram and on the Setup page.
- **Pipeline analyst**: one click audits the pipeline against evidence instead of a description — the last 14 days of session transcripts (tool and skill calls, how often each hook fired, blocked or errored, prompts that read like corrections), the health checks and the always-on context cost. It returns a 0–100 score, a summary, strengths and up to 8 findings, each with its evidence, a recommendation and optional fix steps. Fixes go through the same validation and editors as the advisor's steps; nothing changes until you apply one. Stats from hooks you've since removed are marked as history. The score varies a few points between runs — treat the findings as the signal.

### Setup
Where everything is, in sub-tabs:
- **Skills** — every skill in `~/.claude/skills/` (following symlinks) plus references found in `~/CLAUDE.md`.
  - **Real enable/disable** — disabling moves a skill into `~/.claude/skills-disabled/` so Claude Code stops loading it. Symlink-safe.
  - **Edit** a `SKILL.md` in place behind a diff confirmation; **create** one manually or **generate it with AI**; **delete** behind type-to-confirm (removes a symlink's link, never its target).
  - Search, usage badges (Skill tool calls in your last 30 days of sessions), and a "possible conflicts" detector.
- **Plugins & mods** — plugins, mods (desktop-app UI plugins) and themes with an enable/disable toggle (`claude plugin enable|disable --scope user`, applies to new sessions), plus your marketplaces.
- **Hooks** — every hook by event and where it comes from.
- **MCP & agents** — MCP servers, subagents and slash commands (user-level and from plugins).

Click any skill, plugin, mod, theme, hook, subagent or command to browse its files read-only (file tree + contents). The server resolves each item to its own folder or script and refuses paths outside it.

Skills and plugins are gathered from everywhere Claude Code loads them: `~/.claude/skills`, skills synced from claude.ai (`~/.claude/skills/synced/`), plugins in `~/.claude/plugins`, and plugins installed through the Claude desktop app. Synced and app-installed items are read-only here — they're managed by claude.ai / the app.

Secret-bearing values (env, MCP env/headers) are shown as key names only.

### Marketplace
- **Plugins** — search every plugin in your registered marketplaces (most-installed first) and install with `claude plugin install --scope user` after a confirm step. **Pick for me** asks a model (your choice) to choose plugins that fit your setup and recent projects; it only returns plugins that really exist in the catalog.
- **Skills** — browse and install skills from [`anthropics/skills`](https://github.com/anthropics/skills) with a confirm step, update detection by git blob SHA, and **AI Scout**, which web-searches for open-source skills on a topic.

### Health
- Health checks (invalid `settings.json`, missing or non-executable hook scripts, broken skill symlinks, skill folders without `SKILL.md`, plugins enabled but not installed, MCP servers waiting for auth, each with a fix), the always-on **context cost** per item (plugins via `claude plugin details`, the rest estimated at 4 chars ≈ 1 token), and key settings.
- **History**: every backup in `data/backups/`, newest first. **Restore…** shows the diff from the current file to the backup, refuses if the file changed since that preview, and backs up the current file first — so a restore can itself be undone.

### Everywhere
- Model picker (Haiku / Sonnet / Opus) for every AI-backed action.
- Sidebar navigation, with a running count of tokens spent by AI features.
- Claude Desktop-inspired theme that follows your OS light/dark setting: warm ivory or charcoal, terracotta accent, serif headings.

## Tech stack

- **Backend** — Node/Express (`server/`). Reads `~/.claude`, writes only to the scoped skill dirs and its data dir. API (and built client) on port **4310**.
- **Frontend** — React + Vite + Framer Motion (`client/`). Dev server on port **5173**, proxying `/api` to the backend.
- AI features shell out to your authenticated `claude` CLI in headless mode — no API key needed.

## Running it

### Container (any OS with Docker)

```bash
HOST_UID=$(id -u) HOST_GID=$(id -g) docker compose up --build
```

Then open **http://localhost:4310**. Compose mounts `~/.claude` and `~/.claude.json` at the
same absolute paths they have on the host (and sets `HOME` to match), so paths inside your
config resolve identically. Runtime state goes to `./data`.

- **AI features in the container:** on macOS your Claude credentials live in the Keychain,
  which the container can't read. Run `claude setup-token` on the host, `export
  CLAUDE_CODE_OAUTH_TOKEN=<token>`, then start compose.
- `~/.claude.json` must exist before you start (otherwise Docker creates a directory there).
  Running Claude Code once creates it.
- Skills that are symlinks to folders outside `~/.claude` only resolve if you add that folder
  as an extra volume (e.g. in a `compose.override.yaml`).
- On Windows, run compose from WSL2 so `HOME` and the paths behave like Linux.
- Plugins installed through the **Claude desktop app** (from claude.ai) live in the app's data folder (`~/Library/Application Support/Claude` on macOS). Mount it at the same path and set `CLAUDE_APP_DIR` to include them in the container.

### Native

Requires Node.js 18+ and the `claude` CLI (logged in).

```bash
npm install
npm install --prefix client
npm run dev            # API on :4310 + Vite on http://localhost:5173
# or: npm run build && npm start   → everything on http://localhost:4310
npm test               # node:test suite for the server (no network, temp HOME)
```

If AI features 401, run `claude login` in a terminal — headless calls use your existing CLI
credentials. `DATA_DIR`, `HOST` and `PORT` env vars override the defaults.

### Desktop launcher (Linux / GNOME)

Install an app-menu launcher so you can open the dashboard with a click — it starts the dev
server if it isn't already running, then opens your browser:

```bash
scripts/install-launcher.sh
```

Then search for **Claude Control Panel** in your app menu (or pin it to the dock). Remove it
with `scripts/install-launcher.sh --uninstall`. The app icon lives at `client/public/icon.svg`.

## Safety & scope

- Filesystem writes are limited to `~/.claude/skills/`, `~/.claude/skills-disabled/`, `~/.claude/settings.json` (hooks), the managed section of `~/.claude/CLAUDE.md` (rules), and the data dir. Plugin changes go through the `claude` CLI.
- No file is ever changed without an explicit in-UI confirmation (diff, install-confirm, or type-to-confirm), and every `settings.json` / `CLAUDE.md` write is backed up first and restorable from Health → History.
- Session transcripts under `~/.claude/projects/` are read, never written. Skill usage and project names use only counts and folder names; the pipeline analyst also sends short snippets (≤220 chars, up to 30) of prompts that look like corrections to your own `claude` CLI, alongside counts.
- The API rejects requests whose `Host` isn't localhost (blocks DNS rebinding). Writes also need a localhost `Origin` and a per-run token that the page fetches from `/api/session` — another site can't read it, and the custom header forces a CORS preflight the server never approves.
- AI calls run `claude -p --safe-mode`, so your own hooks, rules and plugins don't fire inside them.

## Project layout

```
server/
  index.js        Express routes
  skills.js       scan / toggle / edit / create / delete skills
  marketplace.js  anthropics/skills catalog + install + update detection
  skillgen.js     AI skill generation
  claude.js       headless `claude -p` calls (skill generation, plugin AI pick)
  suggester.js    AI Scout (headless claude + web search)
  inventory.js    read-only snapshot of the user-level Claude Code setup
  transcripts.js  skill usage, recent projects and pipeline evidence (from session transcripts)
  config.js       plugin toggles (via claude CLI), hook and rule writes with diff + backup, backup history / restore
  analyst.js      pipeline analyst (evidence → scored report)
  hooktest.js     dry-run a hook command against a sample event
  checks.js       setup health checks
  files.js        read-only file browsing per setup item
  cost.js         always-on context token cost
  recommend.js    hook templates, plugin search / AI pick / install, AI advisor + action validation
  paths.js        ~/.claude and DATA_DIR locations
  usage.js        session token accounting
client/
  src/views/      PipelineView, SetupView, MarketplaceView, HealthView, SkillsManager, SkillsMarketplace
  src/components/ PipelineDiagram, PipelineAssistant, PipelineAnalyst, HookEditor, InstructionEditor,
                  HistoryPanel, FileViewer, HealthPanel, ContextCost, PluginDiscovery, SubTabs,
                  DiffView, ModelSelect
  src/styles.css  Claude Desktop-inspired theme
test/             node:test suite (config, checks, recommend, hooktest, analyst)
```

## Notes

- Local runtime state (`data/*.json`) and installed skill directories are gitignored.
- This is a personal, single-user tool — it intentionally has no authentication and should only be run on localhost.
