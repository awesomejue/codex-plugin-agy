# codex-plugin-agy

A role-based local Codex CLI delegation plugin for Antigravity (AGY). Antigravity acts as the orchestrator and tech lead while delegating specialized work to three local Codex roles—supporting both autonomous dispatch and explicit slash commands.

## Roles

| Command | Model Family (Auto-Latest) | Purpose | Sandbox & Config | Session Mode |
| :--- | :--- | :--- | :--- | :--- |
| `/codex-audit` | `astra` | Read-only code and design auditing with structured output and automatic noise filtering | `read-only` + `--ignore-user-config` + `--output-schema` | Ephemeral |
| `/codex-dev` | `sol` | Day-to-day coding, bug fixing, and test writing | Direct `workspace-write` + network enabled (optional `--no-network`, `--worktree`, `--full-access`) | Resumable (`--resume`) |
| `/codex-ops` | `terra` | Desktop app automation, browser verification, and computer use | Full `~/.codex/config.toml` (CUA/MCP enabled) + works outside Git repos | Resumable (`--resume`) |

### Astra Noise Filtering

`/codex-audit` enforces a strict JSON output schema ([config/audit.schema.json](./config/audit.schema.json)) requiring every finding to include a reproducible `concrete_trigger` and a surgical `minimal_fix`. The bridge automatically drops findings classified as `over_engineering`, `over_sanitization`, `speculative_hardening`, `style`, or lacking a concrete failure trigger. Pass `--raw` to inspect unfiltered output.

## Prerequisites

- Git
- Node.js 20+
- Locally installed and authenticated [Codex CLI](https://github.com/openai/codex) (`codex` available on `PATH`)
- [Antigravity CLI](https://antigravity.google) (`agy`)

This plugin never logs in, exports, or copies credentials; it reuses your local Codex CLI authentication directly.

## Installation

### Option 1: Install Skills via `npx skills` (Recommended for Any Agent)

```sh
npx skills add awesomejue/codex-plugin-agy
```

Or install globally without prompts:

```sh
npx skills add awesomejue/codex-plugin-agy -g -y
```

Each skill (`codex-audit`, `codex-dev`, `codex-ops`) is fully self-contained and works standalone when installed via `npx skills`.

### Option 2: Full Antigravity Plugin via `npx` (Includes `rules/AGENTS.md`)

```sh
npx codex-plugin-agy
```

This validates and installs (or upgrades) the full Antigravity plugin (3 skills + autonomous delegation rule [rules/AGENTS.md](./rules/AGENTS.md)). You can also run:

```sh
npx codex-plugin-agy install --reinstall
npx codex-plugin-agy uninstall
```

### Option 3: Install from Source

```sh
git clone https://github.com/awesomejue/codex-plugin-agy.git
agy plugin validate --strict ./codex-plugin-agy
agy plugin install ./codex-plugin-agy
```

Restart or open a new `agy` session after installation. The plugin registers 3 skills (`codex-audit`, `codex-dev`, `codex-ops`) and 1 delegation rule ([rules/AGENTS.md](./rules/AGENTS.md)).

## Usage

### Inside Antigravity

- **Autonomous dispatch**: Ask for coding, auditing, or desktop/browser verification naturally; Antigravity routes to the appropriate specialist role using [rules/AGENTS.md](./rules/AGENTS.md).
- **Explicit slash commands**:
  - `/codex-audit`: Audit uncommitted changes (or `/codex-audit --base main` to diff from the merge-base).
  - `/codex-dev <task>`: Delegate implementation and testing to `sol` directly in the workspace.
  - `/codex-ops <task>`: Delegate desktop app or browser workflows to `terra`.

### Direct CLI Usage

```sh
# 1. Audit uncommitted changes or a branch diff (add --raw for unfiltered output)
node ./skills/codex-audit/scripts/audit.mjs --uncommitted
node ./skills/codex-audit/scripts/audit.mjs --base main

# 2. Run a coding task (direct workspace-write; use --resume to continue or --worktree to isolate)
node ./skills/codex-dev/scripts/dev.mjs --msg "Add edge-case tests and run npm test"
node ./skills/codex-dev/scripts/dev.mjs --resume --msg "Fix the failing assertion"

# 3. Run a computer-use / browser task (inherits full ~/.codex/config.toml CUA/MCP setup)
node ./skills/codex-ops/scripts/ops.mjs --msg "Open the local app and verify layout alignment"
```

## Model Resolution & Configuration

Role defaults live in [config/profiles.json](./config/profiles.json). Models are resolved in this order:

1. Explicit CLI flag `--model <slug>` (also supports `--effort <level>`)
2. Environment variables: `CODEX_AUDIT_MODEL`, `CODEX_DEV_MODEL`, `CODEX_OPS_MODEL`, `CODEX_TIMEOUT_MS`
3. Automatic discovery across `${CODEX_HOME:-~/.codex}/models_cache*.json`, selecting the highest visible API-supported version for each family (`astra`, `sol`, `terra`)
4. `fallbackModel` in `config/profiles.json` if no local model cache is found

## Repository Structure

```text
codex-plugin-agy/
├── assets/logo.svg                 # Plugin icon
├── bin/cli.mjs                     # npx CLI entrypoint (install / uninstall / direct role run)
├── config/
│   ├── audit.schema.json           # Structured JSON schema for Astra audits
│   └── profiles.json               # Role model families, sandboxes, and timeouts
├── rules/AGENTS.md                 # Autonomous delegation and Astra triage rules
├── scripts/bridge.mjs              # Unified Codex bridge (PATH resolution, sessions, filtering)
├── skills/
│   ├── codex-audit/                # /codex-audit skill and entrypoint
│   ├── codex-dev/                  # /codex-dev skill and entrypoint
│   └── codex-ops/                  # /codex-ops skill and entrypoint
├── test/bridge.test.mjs            # Zero-dependency Node test suite
├── plugin.json                     # Antigravity plugin manifest
└── package.json
```

## Security & Boundaries

- All subprocesses are spawned with argument arrays (`shell: false`); task prompts are never interpolated into a shell.
- If the host terminal sandbox blocks Codex (network or `~/.codex` access), Antigravity requests elevated permission via the normal host prompt to run only that single bridge command outside the sandbox, without weakening Codex's own sandbox settings.
- `codex-ops` has desktop/browser automation access and must not execute irreversible external actions (payments, remote deletions, sending external messages) without explicit user approval.

## Development

```sh
npm test
agy plugin validate --strict .
```

## License

[MIT](./LICENSE)
