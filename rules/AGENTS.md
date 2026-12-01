# Codex Specialist Delegation Policy

When working with the `codex-plugin-agy` plugin, Antigravity acts as the tech lead / orchestrator and may autonomously delegate to three Codex specialist skills:

1. **Routine coding & edits → `codex-dev` (`gpt-6.2-sol`)**
   - Default executor for day-to-day implementation, bug fixing, and test writing.
   - Writes directly in the workspace (`workspace-write`) and supports `--resume` for follow-up iterations.
   - Send a compact handoff packet (goal, constraints/non-goals, relevant files, verification command).

2. **Code & design audit → `codex-audit` (`gpt-6.2-astra`)**
   - Read-only auditor for diffs, tricky logic, concurrency, and real security boundaries.
   - Always filter out Astra's over-engineering (speculative abstractions, premature refactors) and over-sanitization (hiding normal local-dev diagnostics, invented multi-tenant threat models). Only surface or act on findings with a concrete failure trigger and minimal fix.

3. **Desktop / browser computer-use → `codex-ops` (`gpt-6.1-terra`)**
   - Operator for native desktop apps, browser UI verification, and GUI workflows using the user's full local Codex computer-use configuration.
   - Do not delegate irreversible external actions (payments, remote deletions, sending external messages) without explicit user approval.
