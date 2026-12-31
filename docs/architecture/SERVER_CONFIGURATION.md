# Server configuration boundaries

Current inventory for overnight hardening, 2026-09-07. Values and credentials are intentionally omitted.

| Boundary | Parser / consumer | Required semantics |
| --- | --- | --- |
| Agentic environment readiness | `lib/deployment/agentic-preflight.mjs` | Unknown-input typed checker; reports names only. Requires agent, lock and material flags exactly `true`, billing `v2`, distributed rate store `supabase`, material deletion `v1`, worker credentials/model, Anthropic key and approved independent verifier. Worker/verifier URLs must be HTTPS. |
| Browser availability projection | `lib/deployment/agentic-availability.ts` | Produces availability booleans, never credentials. Missing-key parity tests compare it with preflight. Availability does not approve activation. |
| Worker model and billing contracts | `lib/agents/worker-config.ts` | Typed success/failure union; rejects missing or placeholder configuration and unsupported billing/store contract versions. |
| Provider timeout | Worker/provider constructors | Existing bounded numeric timeout arguments (150 seconds for agent providers, 30 seconds for passage verification) remain unchanged. |
| Temporary bucket | Material/context/worker server callers | Existing `katedra-temporary-materials` default and explicit server overrides. Scoped canonical manifests must match the selected bucket and expected owner/project paths. |
| Source relevance verdicts | `lib/server/sources/verdict-token.ts` (`/api/chat`, `POST /api/agent-runs`) | HMAC key derived from the existing server-only `SUPABASE_SERVICE_ROLE_KEY` (no new secret). Missing key fails closed (503 `source_screening_unavailable`) for screening and for every task that carries sources. Rotating the service role key invalidates every stored verdict; sources are re-screened (billed). See `docs/product/IZVORI.md`. |
| Production commercial services | `lib/deployment/preflight.mjs` and route checks | Existing explicit server configuration and separate release decision. This branch does not supply credentials or enable flags. |

`npm run typecheck:strict` checks cost policy, worker configuration, active run-context access and the typed staging checker (including their TypeScript dependencies). The ordinary application tsconfig remains non-strict. CI runs the additional ratchet so later edits cannot silently weaken these domains' type guarantees.

This inventory is not a claim that every environment read has been centralized. Further consolidation must preserve existing deployment names, defaults, route contracts and fail-closed behavior; do not migrate all configuration merely to reduce file count.

## Local public library

The server reads `PUBLIC_LIBRARY_DB` as a SQLite file path. Development defaults to `../shared/public-library/index.sqlite` when present. In other environments a missing path disables the library. Use Node 24 with SQLite FTS5. Only verified public identifiers go to the background queue.

Set `PUBLIC_LIBRARY_OPENSEARCH=1` to enable local full-text retrieval. Development enables this automatically when the library file exists. Set it to `0` to use SQLite only. The server sends at most eight topic terms to the fixed loopback endpoint `http://127.0.0.1:19200/library-full/_search` with redirects disabled. The endpoint must be on the same host and does not need public exposure. Retrieval requests only PMC document IDs and has a 1.5 second timeout. SQLite checks the hash, matching body terms, license and 30-day verification window before any candidate is returned. It also provides fallback when the index cannot supply a valid match.

A hit in the body alone goes to “Možda” after the usual eligibility filters. It does not substitute for evidence review. The search coverage shows the retrieval engine. To verify the behavior offline, run `npx --no-install vitest run lib/server/sources/shared-library.test.ts`.

### Udaljena knjižnica

Kad lokalni indeks nije dostupan, poslužitelj može koristiti LIBRARY_SEARCH_URL (HTTPS odredište /v1/search) i LIBRARY_READ_TOKEN za pretragu javnih znanstvenih radova na Neonu preko Rendera. Varijabla pripada isključivo poslužitelju. Nikad ne koristite prefiks NEXT_PUBLIC_. Pretraga šalje temu do 240 znakova, bez rukopisa, identiteta korisnika ili kolačića. Istek vremena ili nedostupan servis ostavlja ostale registre u radu.
