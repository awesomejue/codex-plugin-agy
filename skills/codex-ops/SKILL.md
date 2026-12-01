---
name: codex-ops
description: >-
  Delegate desktop GUI, native macOS app, browser automation, and computer-use
  operations to Codex (latest Terra model) with the user's full local Codex
  computer-use/browser MCP configuration and resumable sessions. Use for UI
  verification, desktop/browser workflows, or when the user invokes /codex-ops.
---

# Codex Ops (Latest Terra)

Use this skill to delegate computer-use, native app, and browser automation tasks to the latest locally available Terra model. Unlike `codex-audit` and `codex-dev`, this role loads the user's full `~/.codex/config.toml` (including `computer-use`, `unified-computer-use`, `browser`, `node_repl`, `cua-driver`, and `chrome-devtools`) and does not require a Git repository.

## How to Run

Resolve the absolute path to `scripts/ops.mjs` relative to this skill's directory:

- Start a new computer-use / browser task:
  ```sh
  node "/abs/path/to/skills/codex-ops/scripts/ops.mjs" <<'EOF'
  Task: ...
  Target app / URL: ...
  Expected outcome / evidence to return: ...
  EOF
  ```
- Continue the previous `codex-ops` session in this directory:
  `node "/abs/path/to/skills/codex-ops/scripts/ops.mjs" --resume --msg "Now click ... and verify ..."`
- Optional flags:
  - `--session <id>`: resume a specific Codex thread ID.

## Safety & Guardrails

- Be explicit about the target application, window, or URL, and what state or observation to report back.
- Never delegate irreversible external actions (payments, deleting remote data, sending external messages/emails, publishing) unless the user has explicitly asked for that exact action.
- If the host terminal sandbox blocks execution (`could not start in this host sandbox`), re-run only this single `node` command outside the host sandbox (e.g. `BypassSandbox: true`) so the user can approve it through the normal prompt.
