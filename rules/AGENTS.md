# Codex Specialist Delegation Policy

When working with the `codex-plugin-agy` plugin, Antigravity acts as the tech lead / orchestrator and may autonomously delegate to three Codex specialist skills:

1. **Routine coding & edits → `codex-dev` (latest `sol` model)**
   - Default executor for day-to-day implementation, bug fixing, and test writing.
   - Writes directly in the workspace (`workspace-write` with outbound network enabled by default; pass `--no-network` for offline runs or `--full-access` when host tools outside the workspace are strictly required) and supports `--resume` for follow-up iterations.
   - Send a compact handoff packet (goal, constraints/non-goals, relevant files, verification command) and instruct it to stop and report immediately if blocked by sandbox or network permissions instead of retrying in a loop.
   - Do **not** delegate authenticated web scraping or virtual-scrolling web docs (e.g. online docs, Notion, Figma) to `codex-dev`; collect those with `codex-ops` first, then hand the extracted context to `codex-dev`.

2. **Code & design audit → `codex-audit` (latest `astra` model)**
   - Read-only auditor for diffs, tricky logic, concurrency, and real security boundaries.
   - Always filter out Astra's over-engineering (speculative abstractions, premature refactors) and over-sanitization (hiding normal local-dev diagnostics, invented multi-tenant threat models). Only surface or act on findings with a concrete failure trigger and minimal fix.

3. **Desktop / browser computer-use → `codex-ops` (latest `terra` model)**
   - Operator for native desktop apps, authenticated browser workflows, virtual-scrolling web docs/Figma/dashboards, and GUI verification using the user's full local Codex computer-use configuration.
   - Do not delegate irreversible external actions (payments, remote deletions, sending external messages) without explicit user approval.
