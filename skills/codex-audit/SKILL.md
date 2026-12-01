---
name: codex-audit
description: >-
  Delegate code or design auditing to Codex (latest Astra model) in read-only mode
  with structured output and automatic filtering of over-engineering and
  over-sanitization noise. Use when auditing git diffs, PRs, tricky logic,
  concurrency, or security boundaries, or when the user invokes /codex-audit.
---

# Codex Audit (Latest Astra)

Use this skill to run a focused, read-only audit with the latest locally available Astra model while filtering out Astra's tendency to over-engineer or over-sanitize.

## How to Run

Resolve the absolute path to `scripts/audit.mjs` relative to this skill's directory and run it in the target workspace:

- Uncommitted changes (default):
  `node "/abs/path/to/skills/codex-audit/scripts/audit.mjs" --uncommitted`
- Against a base Git ref:
  `node "/abs/path/to/skills/codex-audit/scripts/audit.mjs" --base main`
- With an extra focus or non-git design/code audit:
  `node "/abs/path/to/skills/codex-audit/scripts/audit.mjs" --msg "Check race conditions in session save"`
  (Or pass multiline input via stdin with a single-quoted heredoc.)
- Show unfiltered raw findings (only when the user explicitly asks):
  add `--raw`.

## Sandbox & Permissions

Codex requires network access and local `~/.codex` auth. If the host terminal sandbox blocks execution (`could not start in this host sandbox`), re-run only this single `node` command outside the host sandbox (e.g. `BypassSandbox: true`) so the user can approve it through the normal prompt. Never weaken Codex's own `read-only` sandbox.

## Post-Audit Triage (AGY Responsibility)

The bridge already drops findings tagged `over_engineering`, `speculative_hardening`, `over_sanitization`, `style`, or lacking a concrete failure trigger. After receiving the remaining findings:

1. Apply one final pragmatic pass using the current conversation context.
2. Drop any remaining suggestion that asks for speculative abstractions, premature refactoring, or paranoid hiding of normal local-dev diagnostics.
3. Present only actionable defects with their locations, concrete triggers, and minimal fixes. If the user wants them fixed, delegate the surgical fix to `codex-dev`.
