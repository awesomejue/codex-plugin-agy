---
name: codex-dev
description: >-
  Delegate day-to-day coding, bug fixing, test writing, and surgical edits in
  the current workspace to Codex (latest Sol model) with direct workspace-write
  access and resumable sessions. Use for routine implementation tasks or when
  the user invokes /codex-dev.
---

# Codex Dev (Latest Sol)

Use this skill to delegate routine coding, bug fixes, and tests to the latest locally available Sol model. It writes directly in the workspace (`workspace-write`) and saves its session ID so follow-up fixes can resume with `--resume`.

## How to Run

Resolve the absolute path to `scripts/dev.mjs` relative to this skill's directory and run it in the target workspace:

- Start a new coding task (prefer a single-quoted heredoc for multiline instructions):
  ```sh
  node "/abs/path/to/skills/codex-dev/scripts/dev.mjs" <<'EOF'
  Goal: ...
  Constraints / Non-goals: ...
  Files: ...
  Verification command: ...
  EOF
  ```
- Continue the previous `codex-dev` session in this workspace (e.g., to fix failing tests or audit findings):
  `node "/abs/path/to/skills/codex-dev/scripts/dev.mjs" --resume --msg "Fix the failing edge case in ..."`
- Optional flags:
  - `--worktree`: isolate edits in a managed Git worktree instead of writing directly to the current working tree.
  - `--with-user-config`: load `~/.codex/config.toml` if the task specifically needs user-configured Codex MCP servers.
  - `--no-network`: disable outbound network access inside `workspace-write` (network access is enabled by default for package managers and APIs).
  - `--full-access`: use `danger-full-access` only when the task strictly needs host tools, credential stores, or daemons outside the workspace (e.g. Docker, Xcode, local credential helpers).
  - `--session <id>`: resume a specific Codex thread ID.

## Handoff Best Practices

Keep the task packet compact and concrete:
1. State the exact goal and acceptance/verification command.
2. List known relevant files and explicit non-goals (avoid dumping unrelated chat history).
3. Instruct `codex-dev` to fail fast and report immediately if blocked by sandbox, network, or auth errors instead of retrying in a loop.
4. Never use `codex-dev` to scrape authenticated or virtual-scrolling web pages (e.g. online docs, Figma, web dashboards); use `codex-ops` to gather that content first.
5. After `codex-dev` finishes, review the reported workspace changes (`git status --short` / diff). For non-trivial changes, optionally follow up with `codex-audit`.

## Sandbox & Permissions

Codex requires network access and local `~/.codex` auth. If the host terminal sandbox blocks execution (`could not start in this host sandbox`), re-run only this single `node` command outside the host sandbox (e.g. `BypassSandbox: true`) so the user can approve it through the normal prompt.
