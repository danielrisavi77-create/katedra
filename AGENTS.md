# Katedra autonomous engineering rules

## Product completion target

Work toward `V1 PRODUCT COMPLETE` as defined in the autonomous completion
criteria and Golden Journeys under `docs/autonomous/`. Do not invent P4
features when a required P0–P3 issue remains unresolved.

## Non-negotiable boundaries

- Katedra owns academic process, planning, evidence quality, writing workflow,
  mentor feedback and defense preparation.
- Lekta is the only technical DOCX/compliance authority.
- The manuscript is local-first canonical content; never send full manuscript
  text through `/api/state` or put it in shared logs.
- Entitlements are project-specific and must be checked server-side. Wallet
  balance is never an authority for product access.
- AI proposals require verification and user confirmation unless the user has
  explicitly activated the bounded autonomous mode. Autonomous mode still
  requires source, policy, billing and quality gates.

## Development loop

Before substantive changes: inspect the current Git state, relevant
architecture documents, and recent tests. Fix the highest-priority
evidence-backed root cause, add a regression test when feasible, run focused
tests (`npm run check`, which covers only the branch diff), then run every gate
with `npm run check:full` (audit, typecheck, strict, lint, test, build). For UI or
integration work, verify the affected route on localhost and run the available
browser checks. Failing gate logs are in `.check-logs/`.

Never expose secrets, reset user work, weaken authorization, or enable agentic
feature flags before the canonical Lekta preflight and staging release gate
pass.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
