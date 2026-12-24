# Katedra billing RPC contract

Katedra must not call Anthropic in a production environment until
`KATEDRA_BILLING_RPC_CONTRACT=v2` is configured. The v2 contract is owned by
the Lekta repository and must be deployed there; this repository does not add
or alter database migrations.

## Function

The canonical function remains `katedra_consume` and accepts:

- `p_user`: authenticated user UUID
- `p_project_id`: canonical `academic_project_id`
- `p_request_id`: UUID generated for the AI attempt
- `p_charged`: weighted internal token charge
- `p_model`: provider model identifier
- `p_in`: observed input tokens
- `p_out`: observed output tokens

Lekta migration `0083_billing_pending_marker.sql` also provides
`katedra_mark_pending(p_user, p_project_id, p_request_id,
p_estimated_charge, p_model)`. Katedra calls it when a provider attempt has
started but token usage or the consume result is not trustworthy. It creates a
durable `pending_reconciliation` billing attempt and releases only the rate
reservation; it must never be treated as a successful settlement.

It must return a row/object with `status` equal to `settled` or
`already_settled`. Any missing, unknown, or ambiguous result is treated as
`pending_reconciliation` by Katedra.

## Required behavior

The database function must be atomic and idempotent on `(user_id, request_id)`:

1. The first valid settlement debits the wallet and records usage.
2. Repeating the same request returns `already_settled` and does not debit
   again.
3. A different user or project cannot reuse another request’s identity.
4. A wallet failure returns a controlled error without a successful AI billing
   trace.
5. A timeout or unknown result remains reconcilable; it must not be retried by
   blindly issuing a second debit.

The Katedra process-local promise guard prevents duplicate work inside one
request, but it is not the idempotency mechanism. The database function is the
authority across retries, tabs, server instances, and reconnects.

## Project Pass duplicate protection

Checkout performs an optimistic active-Pass check, and the webhook repeats it
before granting a paid session. `katedra_pass_purchase_state` (Lekta 0227) says
whether the project's Pass is `none`, `active` or `spent`. A spent, expired or
refunded Pass may be bought again and the budgets add up. If the Pass is still
`active` for the same `(user_id, academic_project_id)`, the later session is logged as
`duplicate_project_pass`, receives no second entitlement or wallet grant, and
is refunded through Stripe using an idempotency key derived from the later
session ID. If the session has no payment intent or the refund fails, the
webhook returns a non-2xx response and records a reconciliation-pending event;
it must not acknowledge the event as successfully handled.
This sequential defense-in-depth check does not replace a Lekta-side atomic
unique constraint or purchase-grant RPC; that contract must also make the
concurrent case safe and define the final refund/manual-review ownership for a
paid duplicate session. The Stripe refund is idempotent, but operations must
still monitor failed refund events.

## Release requirement

Before enabling the environment flag, Lekta must provide an integration test
covering two concurrent calls with the same `p_request_id`, a repeated call
after a successful settlement, insufficient balance, and a timeout/retry
reconciliation path. Until that evidence exists, chat fails closed with HTTP
503 before contacting Anthropic.

Right before that refund the webhook reads the session's own entitlement again:
Stripe may deliver one event twice, and the other delivery may just have granted
this very Pass. After a successful refund it also calls `katedra_revoke_pass`, so
a refunded payment never keeps or later receives a Pass. Refund state lives in
the Lekta 0221 ledger; a full refund or a dispute revokes the Pass. A bank
inquiry (`warning_*`) does not. A won dispute or a failed refund is only logged
as `manual_review_required`; the owner decides whether to restore the Pass.

## v3: AI budget per paid Pass (Lekta 0219)

Owner decision 2026-12-12: the AI spending limit applies per paid Pass (per
project package), not per day. Lekta migration `0219_katedra_pass_budget.sql`
adds an overload of the reservation RPC:

```text
katedra_reserve_request(p_user, p_request_id, p_estimated_charge, p_project_id)
```

- A project with an active Katedra Pass spends the budget of that Pass
  (`public.katedra_pass_budgets`, internal units `in + 5 x out`): settled or
  reconciling charges of reservations tied to the Pass, open estimates, and
  project charges without a reservation since the Pass was bought. When the
  budget is exhausted the RPC returns `status: "budget"`, never `"rate"`.
- `"rate"` and `"concurrency"` remain the per-user abuse guard (8 requests and
  2 open reservations per minute).
- A project without a Pass keeps the daily safety ceiling (100000 units) and
  returns `status: "daily_ceiling"`.
- Every v3 answer carries `scope`, `budget`, `spent` and `remaining`; Katedra
  forwards `scope`, total and remaining as `x-katedra-budget-*` headers and the
  studio shows the remaining share of the Pass budget.
- The 3-argument v2 signature is unchanged for current deployments; its daily
  ceiling no longer counts reservations tied to a Pass.

Proposed budgets (owner can change them with
`update public.katedra_pass_budgets set budget_units = ... where work_type = ...`;
a later `supabase db push` does not overwrite them):

| Pass | Budget (units) | Full paper estimate (units, 2.2 tokens/word) | Worst-case cost |
|---|---|---|---|
| seminarski | 1 000 000 | about 406 000 (about 268 000 at the 20 000 limit) | about 4 USD |
| zavrsni | 1 500 000 | about 694 000 (about 436 000 before) | about 6 USD |
| diplomski | 2 000 000 | about 860 000 (about 554 000 before) | about 8 USD |

Owner decision 2026-12-12 raised the per-call input limit from 20 000 to
60 000 characters (`AI_COST_LIMITS.maxInputChars`). The paper estimate now
counts one drafting call per subchapter, each with the full context
(`lib/server/ai/cost-estimate.ts`, `node scripts/cost-per-paper.mjs`), so these
budgets cover about 2 to 3 papers (2.2 to 2.5 at 2.2 tokens/word, 2.9 to 3.3 at
1.6) instead of about four. The 2.2 column scales all Croatian text (context,
prompt and output), not only the output. Keeping about four papers at 2.2
tokens/word needs about 1.6M / 2.8M / 3.4M units; that is an open owner
decision applied in the Lekta
database, not in Katedra (see `docs/product/MODELI_I_TROSAK.md`).

Katedra switches with `KATEDRA_BILLING_RPC_CONTRACT=v3` only after 0219 is
applied in the Lekta database; `v3` is accepted everywhere `v2` is. Responses:
`budget` returns HTTP 402 with reason `budget` and the message "Iskorišten je
proračun ovog paketa za AI pisanje. ..."; `rate`/`concurrency` return 429 with
the wait message; `daily_ceiling` returns 429 with reason `daily_ceiling`. The
server autopilot stops the step as `blocked` with issue code
`pass_budget_exhausted` instead of waiting for reconciliation.
