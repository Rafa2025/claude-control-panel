# Claude Control Panel

A local web dashboard for seeing and managing your whole [Claude Code](https://claude.com/claude-code)
setup — skills, plugins, mods, themes, hooks, MCP servers, subagents and commands — instead of
digging through `~/.claude` by hand. Runs on localhost for a single user, natively or in a container.

> Built as a learning project. No auth, no cloud — it reads your user-level `~/.claude`
> config and shells out to the `claude` CLI, nothing else.

## Features

### Setup
- One read-only view of the user-level setup: enabled skills, plugins, mods (desktop-app UI plugins), themes, hooks, MCP servers, subagents, slash commands, marketplaces and key settings.
- **Session pipeline diagram**: what loads into every session (CLAUDE.md, skills, plugins, mods, MCP, subagents, commands) feeding the lifecycle events in firing order, with each event's hooks attached.
- **Edit hooks from the diagram**: press **+** on an event to add a hook, or click a `settings.json` hook to remove it. Every change shows the exact `settings.json` diff first, saves a backup to `data/backups/`, and is refused if the file changed since the preview. Plugin-provided hooks are read-only.
- **Enable/disable plugins and mods** with the toggle on each card — runs `claude plugin enable|disable --scope user`; takes effect in new sessions.
- Secret-bearing values (env, MCP env/headers) are shown as key names only.
- **Health checks**: invalid `settings.json`, hook scripts that are missing or not executable, broken skill symlinks, skill folders without `SKILL.md`, plugins enabled but not installed, MCP servers waiting for auth — each with a fix.
- **Context cost**: the tokens loaded into every session before your first prompt, per item. Plugins use `claude plugin details`; skills, subagents, commands and CLAUDE.md are estimated (4 chars ≈ 1 token).
- **Hook templates**: the add-hook dialog offers ready-made hooks for that event (desktop notifications, git status at session start, Prettier after edits, prompt log, transcript backup before compaction) that you can edit before saving.
- **Discover plugins**: search every plugin in your registered marketplaces (most-installed first) and install with `claude plugin install --scope user` after a confirm step. **Pick for me** asks a model (your choice) to choose plugins that fit your setup and recent projects; it only returns plugins that really exist in the catalog.

### Skills manager
- Lists every skill in `~/.claude/skills/` (following symlinks) plus references found in `~/CLAUDE.md`, showing name, description, source, and enabled state.
- **Real enable/disable toggle** — disabling physically moves a skill into `~/.claude/skills-disabled/` so Claude Code actually stops loading it (not just a cosmetic flag). Symlink-safe.
- **Edit** a skill's `SKILL.md` in-place, with a line-diff confirmation before anything is written to disk.
- **Create a skill** manually, or **generate one with AI** from a plain-English description — the draft always lands in the editor for review before it's saved.
- **Delete** a skill behind a type-the-name-to-confirm modal (removes a symlink's link, never its target).
- Search, per-skill usage badges, and a heuristic "possible conflicts" detector for skills with overlapping trigger descriptions.

### Marketplace
- Browse and install skills from the [`anthropics/skills`](https://github.com/anthropics/skills) repo, with a confirm-before-download step showing file count and target path.
- Parallel downloads (won't time out or truncate on large multi-file skills).
- **Update detection** — installed skills are diffed against the repo by git blob SHA and flagged when an update is available.
- **AI Scout** — describe a topic and a background `claude` call web-searches for relevant open-source skills; suggestions are individually dismissable.

### AI Advisor
- Describe what you want to do; a `claude` call (guided by prompt-engineering methodology) recommends relevant local skills and drafts a ready-to-paste Claude Code prompt.
- Asks clarifying questions when the request is vague, keeps a prompt history you can reload/re-run, and can export the prompt to a file with the shell command to run it.

### Sessions
- Lists Claude Code sessions active in the last 24 hours, read from the transcripts in `~/.claude/projects/`.
- Click one to watch its **live activity** — thinking, tool calls, commands run, and results — updated every few seconds (pausable).

### Everywhere
- Model picker (Haiku / Sonnet / Opus) for every AI-backed action.
- Session token counter and a health strip (`claude` CLI present / logged in) in the nav.
- Claude Desktop-inspired theme with a light/dark toggle (remembers your choice, follows the OS preference on first visit): warm ivory or charcoal, terracotta accent, serif headings.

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

### Native

Requires Node.js 18+ and the `claude` CLI (logged in).

```bash
npm install
npm install --prefix client
npm run dev            # API on :4310 + Vite on http://localhost:5173
# or: npm run build && npm start   → everything on http://localhost:4310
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

- Filesystem writes are locked to `~/.claude/skills/`, `~/.claude/skills-disabled/`, and the data dir. The Sessions view additionally *reads* (never writes) Claude Code session transcripts under `~/.claude/projects/` — so it will display the content of your local Claude conversations. Since it's a single-user localhost tool, that stays on your machine.
- No skill file is ever changed without an explicit in-UI confirmation (diff, install-confirm, or type-to-confirm).
- The API rejects requests whose `Host` isn't localhost and writes whose `Origin` isn't a localhost page, so other websites can't reach it (including via DNS rebinding).

## Project layout

```
server/
  index.js        Express routes
  skills.js       scan / toggle / edit / create / delete skills
  marketplace.js  anthropics/skills catalog + install + update detection
  skillgen.js     AI skill generation
  advisor.js      AI Advisor (headless claude)
  suggester.js    AI Scout (headless claude + web search)
  inventory.js    read-only snapshot of the user-level Claude Code setup
  sessions.js     session list, live activity feed, skill usage (from transcripts)
  health.js       claude CLI / login health
  config.js       plugin toggles (via claude CLI), hook add/remove with diff + backup
  checks.js       setup health checks
  cost.js         always-on context token cost
  recommend.js    hook templates, plugin search / AI pick / install
  paths.js        ~/.claude and DATA_DIR locations
  history.js      advisor prompt history
  usage.js        session token accounting
client/
  src/views/      SetupView, SkillsManager, Marketplace, AdvisorView, SessionsView
  src/components/ PipelineDiagram, HookEditor, HealthPanel, ContextCost,
                  PluginDiscovery, DiffView, ModelSelect
  src/styles.css  Claude Desktop-inspired theme
```

## Notes

- Local runtime state (`data/*.json`) and installed skill directories are gitignored.
- This is a personal, single-user tool — it intentionally has no authentication and should only be run on localhost.
