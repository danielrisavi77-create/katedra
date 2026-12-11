# Katedra — Claude Code instructions

Katedra = academic content/process copilot in the Lekta × Katedra Academic Suite: topic and research planning, research questions/hypotheses, structure and writing workflow, argumentation, methodology, evidence quality, clarity, mentor feedback, progress/deadlines, defense prep, and explaining/planning fixes for Lekta findings. Charter `VIZIJA.md`, target `AGENTS.md`.

## Hard boundaries (never weaken)

**Lekta is the exclusive technical/document verification authority.** Katedra MUST NOT:
- implement a competing DOCX technical validator or issue its own technical/compliance score;
- claim margins, fonts, styles, Word fields, TOC/SEQ/REF, citation or bibliography mechanics are formally correct;
- mark a deterministic Lekta finding `VERIFIED_FIXED` without a fresh Lekta analysis;
- present LLM judgment as deterministic document verification.
Katedra may explain a Lekta finding and help fix it; the re-check belongs to Lekta. If a feature seems to cross this line, stop and classify it (content/process vs technical verification) before coding.

**Database:** the Lekta production Supabase project is the single Auth/DB authority. No production Academic Suite DDL or new production migrations here; schema changes land in Lekta first, Katedra then consumes the contract. Preserve `auth.users.id`, `academic_projects.id`, `LektaResult`/handoff schema versioning, project and entitlement contracts. Cross-product contract changes need coordinated Lekta + Katedra updates and an end-to-end handoff test before merge.

**Secrets:** never print, commit or copy values from `.env*`. Public browser variables may be named in docs; server credentials stay in secret stores. Deferred features (AI chat, Stripe payments, server-admin billing) must not be activated silently: they need their server secrets and a separate release decision.

## Git

GitHub `master` is canonical; a laptop or session never is. Before substantive work: `git status` → commit/stash existing work → `git fetch origin` → branch from current `master` (`claude/<task>`, `feature/<task>`, `fix/<task>`). Never develop on, force-push or rewrite `master`; never discard uncommitted user work. Merge older local work into a newer `master` deliberately, from its own branch, keeping the architecture and boundary. Substantive changes go through a PR; local green never replaces CI.

## PRs and merging (fast path)

- Required checks on `master`: `check`, `browser-e2e` and `gitleaks`. On PRs `browser-e2e` is skipped (it runs on `workflow_dispatch`, or on PRs once repo var `BROWSER_E2E_ON_PR=1`), and a skipped job counts as passed. A PR that changes only `*.md`/`docs/` skips the `check` gates. GitGuardian, Netlify and Mergify are informational: a red one does not block.
- Branches do not have to be up to date with `master`. Merge `master` into a branch only on a real conflict, never just to refresh CI. Changing a PR's base does not start CI; a push does.
- Open review threads block the merge. Fix the finding (or reply why not) and resolve the thread in the same pass.
- CI takes about 1–2 min. Watch it with `gh pr checks <n> --watch --interval 30` and do other work meanwhile; don't wait with long blind sleeps.
- Agents merge their own PRs; don't hand merging back to the owner. Docs-only PRs: turn on auto-merge at creation (`gh pr merge <n> --auto --merge`). Code PRs: merge as soon as the required checks are green, with `gh pr merge <n> --merge` (`--auto` is refused on an already mergeable PR); do not wait for a Codex review (owner decision 2026-12-11). If a review comment arrives anyway, fix or answer it and resolve the thread. PRs touching billing/entitlements or deletion get a `critical`-tier review before merge; for auth, `/api/state`, the agent worker and the ledger it is recommended. Never merge a PR that activates a deferred feature or a Lekta migration PR before its deploy path is known; say so in the PR body.
- After a batch of merges, read master's Foundation check and fix forward before the next batch.
- Several PRs touching the same file: list the merge order in the PR bodies and fix the later PR right after the earlier one lands.

## Checks

- While coding: `npm run check`. It runs only what the branch diff touches: incremental tsc, cached eslint on changed files, `vitest related`, and strict tsc if needed. Use `--only=` / `--skip=` / `--dry` to pick gates.
- Before a PR or finish: `npm run check:full` (the same gates as CI `check`).
- Each gate prints one line. A failure prints its tail, and the full log is in `.check-logs/<gate>.log`, so read that instead of rerunning. Locally, heavy gates run one at a time with 2 workers and stop below 2 GB free RAM.
- If you touch Auth, `/api/state`, project identity, the Lekta handoff or the workflows, also run the matching `npm run test:e2e:*`.

## Models and parallel work (`.claude/agents/`)

- `scout` (Haiku): search, reading, logs/CI, running checks.
- `implementer` (Sonnet): normal code and tests.
- `critical` (Opus high): auth, billing/entitlements, `/api/state`, the Lekta boundary, contracts, security, critical PR review.
- `advisor` (Fable): a second opinion before big steps and at "done".
- After two misses on the same task, move up one tier.
- Independent tasks go out as one wave of parallel agents. Each file has one owner.
- Give each agent a narrow brief (files, goal, done-criterion). It returns a conclusion, not file dumps.
- Read files with grep or offsets rather than whole. Never re-read what you already have. A manual sequence done twice becomes a script.

## Read only when relevant

Architecture: `docs/architecture/CURRENT_ARCHITECTURE.md`, `lib/academic-suite/`. Agentic: `AGENTIC_RUN_CONTRACT*.md`, `AGENT_EXECUTION_RECOVERY.md`. Billing: `KATEDRA_BILLING_RPC_CONTRACT.md`, `KATEDRA_PROJECT_ACCESS_CONTRACT.md`. Lekta/schema: `LEKTA_KATEDRA_CROSS_REPO_COMPATIBILITY.md`, `SHARED_SUPABASE_SCHEMA.md`. Release: `docs/release/`.

Small, reviewable changes, each fix with a regression test. Do not swap working shared-foundation compatibility code for style unless the migration path and regression coverage are explicit.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
