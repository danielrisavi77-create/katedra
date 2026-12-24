// ============================================================
// KATEDRA — Stripe Checkout (Project Pass, jednokratno plaćanje)
// POST { projectId, package: 'seminarski' | 'zavrsni' | 'diplomski' }
//
// Audit 4: checkout prodaje ENTITLEMENT za konkretan academic_project_id,
// ne apstraktne AI kredite. Wallet top-up (tokens) i dalje putuje u Stripe
// metadata jer webhook i dalje puni katedra_wallets kao INTERNI spend-guard
// (vidi app/api/webhook/route.js) — ali projectId/product_key su primarni
// commercial signal, ne tokens/amount_eur.
//
// Faza 1 stavka 3 (verificirano izravno protiv Lekta repozitorija, ne
// pretpostavljeno): stvarna `entitlements` shema (Lekta migracije 0001, 0002,
// 0035 — supabase/migrations/) NEMA `scope`/`capabilities` kolone, a `status`
// default je 'active' bez pretpostavke. Query dolje sad koristi STVARNE
// kolone (`academic_project_id`, ne `project_id`; nema `scope` filtera).
// Isto vrijedi za webhook insert — v. app/api/webhook/route.js.
// ============================================================
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getStripe } from '@/lib/stripe'
import { KATEDRA_PACKAGES } from '@/lib/stripe/catalog'
import { validateCheckoutConfirmation, validateCheckoutProject } from '@/lib/stripe/checkout-validation'
import { isAdminOverrideUser } from '@/lib/auth/admin-access'
import { resolveOwnedProjectResult } from '@/lib/academic-suite/repositories/projects'
import { isPassSellable } from '@/lib/stripe/sellable-passes'
import { isRefundedPayment, readPassPurchaseState } from '@/lib/stripe/pass-contract.js'
import { readProjectLock } from '@/lib/academic-suite/project-lock'
import { validateWithdrawalWaiver, withdrawalWaiverMetadata } from '@/lib/stripe/withdrawal-waiver'
import { katedraPassProductFilter } from '../../../lib/katedra-pass-catalog.js'
import { JSON_BODY_LIMITS, readJsonBody } from '@/lib/http/json-body.js'
import { validateSameOriginRequest } from '@/lib/http/request-origin.js'
import { getRequestId, withRequestId } from '../../../lib/observability/request-id.js'
import { logOperationalEvent } from '../../../lib/observability/operational-events'
import { isBillingRpcContractEnabled } from '../../../lib/ai/billing-rpc-contract.mjs'

// tokens = obračunski tokeni (input + 5×output) za interni wallet hard cap,
// NEPROMIJENJENI od prije repricinga — VIZIJA.md: "cijena mora signalizirati
// vrijednost, ne jeftinoću", ne cost-plus. Cijene su charter-ove
// ("Monetizacija" §, donja granica nikad ispod 19/49/99 €).
//
// entitlementWorkType koristi ISTI rječnik kao Lekta entitlements.work_type
// CHECK constraint ('seminarski'|'zavrsni'|'diplomski'|'doktorski') — pkgKey
// se poklapa 1:1, bez mapiranja. workType (englesko: seminar/final/graduate)
// je zaseban rječnik za academic_projects.work_type/work_type_canonical.
export async function POST(req) {
  return withRequestId(await handlePOST(req), getRequestId(req))
}

async function handlePOST(req) {
  const origin = validateSameOriginRequest(req, { allowMissingOrigin: process.env.NODE_ENV !== 'production' })
  if (!origin.ok) return Response.json({ error: origin.error }, { status: origin.status })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Prijavi se.' }, { status: 401 })
  if (isAdminOverrideUser(user) && process.env.NODE_ENV !== 'production') {
    return Response.json({ error: 'Ovaj račun ima aktivan admin pristup; plaćanje nije potrebno.', adminOverride: true }, { status: 409 })
  }
  if (process.env.NODE_ENV === 'production' && process.env.KATEDRA_PROJECT_LOCKS_ENABLED !== 'true') {
    console.error(JSON.stringify({ eventName: 'checkout_project_lock_contract_unavailable' }))
    return Response.json({ error: 'Plaćanje trenutno nije dostupno dok server-side zaključavanje projekta nije aktivno.' }, { status: 503 })
  }
  if (process.env.NODE_ENV === 'production' && !isBillingRpcContractEnabled()) {
    console.error(JSON.stringify({ eventName: 'checkout_billing_contract_unavailable' }))
    return Response.json({ error: 'Plaćanje trenutno nije dostupno dok server-side billing ugovor nije aktivan.' }, { status: 503 })
  }

  const parsed = await readJsonBody(req, JSON_BODY_LIMITS.checkout)
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status })
  let pkgKey, projectId, topic, lockConfirmation, withdrawalWaiver, withdrawalWaiverVersion
  ;({ package: pkgKey, projectId, topic, lockConfirmation, withdrawalWaiver, withdrawalWaiverVersion } = parsed.value || {})
  const pkg = KATEDRA_PACKAGES[pkgKey]
  if (!pkg) return Response.json({ error: 'Nepoznat paket.' }, { status: 400 })
  // Samo dokazani Passovi (KATEDRA_SELLABLE_PASSES); zadano nista nije kupljivo.
  if (!isPassSellable(pkgKey)) return passNotSellable()
  projectId = typeof projectId === 'string' ? projectId.trim() : ''
  if (!projectId) return Response.json({ error: 'Nedostaje projekt. Spremi radni prostor prije kupnje.' }, { status: 400 })

  // Server-side ownership + work-type check — resolveOwnedProject accepts the
  // legacy guest alias during migration, but every commercial operation below
  // continues with the canonical UUID only.
  const ownedProjectResult = await resolveOwnedProjectResult(supabase, { userId: user.id, projectId })
  if ('error' in ownedProjectResult) {
    logOperationalEvent({ eventName: 'checkout_project_lookup_failed', userId: user.id, projectId, error: ownedProjectResult.error }, 'error')
    return Response.json({ error: 'Projekt trenutačno nije moguće provjeriti.' }, { status: 503 })
  }
  const ownedProject = ownedProjectResult.value
  if (!ownedProject) return Response.json({ error: 'Projekt nije pronađen za ovaj račun.' }, { status: 404 })
  const canonicalProjectId = ownedProject.projectId
  const { data: project, error: projectError } = await supabase
    .from('katedra_projects')
    .select('project_id, work_type_canonical, topic')
    .eq('user_id', user.id)
    .eq('project_id', canonicalProjectId)
    .maybeSingle()
  if (projectError) return Response.json({ error: 'Provjera projekta nije uspjela.' }, { status: 500 })
  if (!project) return Response.json({ error: 'Projekt nije pronađen za ovaj račun.' }, { status: 404 })
  const validation = validateCheckoutProject({
    projectId: canonicalProjectId,
    workTypeCanonical: project.work_type_canonical,
  }, pkgKey)
  if (!validation.ok) return Response.json({ error: validation.error }, { status: validation.status })
  const confirmation = validateCheckoutConfirmation({ topic, projectTopic: project.topic, lockConfirmation })
  if (!confirmation.ok) return Response.json({ error: confirmation.error }, { status: confirmation.status })
  // EU/ZZP: digitalni sadržaj s trenutnim pristupom traži izričit zahtjev i
  // potvrdu gubitka prava na odustajanje prije prve naplate.
  const waiver = validateWithdrawalWaiver({ withdrawalWaiver, withdrawalWaiverVersion })
  if (!waiver.ok) return Response.json({ error: waiver.error, code: waiver.code }, { status: waiver.status })

  const { data: existing, error: existingError } = await supabase
    .from('entitlements')
    .select('id')
    .eq('user_id', user.id)
    .eq('academic_project_id', project.project_id)
    .eq('provider', 'stripe')
    .or(katedraPassProductFilter())
    .eq('status', 'active')
    .gt('purchase_expires_at', new Date().toISOString())
    .limit(1)
    .maybeSingle()
  if (existingError) return Response.json({ error: 'Provjera postojećeg Passa nije uspjela.' }, { status: 500 })
  const repurchase = await checkRepurchase(supabase, {
    userId: user.id, projectId: project.project_id, productKey: pkgKey, topic: topic.trim(), hasActivePass: Boolean(existing),
  })
  if (repurchase) return repurchase

  const appUrl = process.env.NEXT_PUBLIC_APP_URL
  if (!appUrl || !/^https?:\/\//i.test(appUrl)) {
    console.error(JSON.stringify({ eventName: 'checkout_app_url_unavailable', userId: user.id, projectId: project.project_id }))
    return Response.json({ error: 'Plaćanje trenutno nije konfigurirano.' }, { status: 503 })
  }

  const noBudget = await refuseWithoutPassBudget({ userId: user.id, projectId: project.project_id, productKey: pkgKey })
  if (noBudget) return noBudget

  try {
    const stripe = getStripe()
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: user.email ?? undefined,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: 'eur',
          unit_amount: Math.round(pkg.eur * 100),
          product_data: { name: pkg.name },
        },
      }],
      metadata: {
        user_id: user.id,
        academic_project_id: project.project_id,
        product_key: pkgKey,
        product_id: pkg.productId,
        topic: topic.trim(),
        lock_confirmation: 'true',
        tokens: String(pkg.tokens),
        amount_eur: String(pkg.eur),
        ...withdrawalWaiverMetadata(),
      },
      success_url: `${appUrl}/pisi?placeno=1`,
      cancel_url: `${appUrl}/pisi?placeno=0`,
      // Potrošen Pass može opet dobiti dio proračuna, pa se ta uplata ne ostavlja otvorena cijeli dan (Stripeov najmanji rok je 30 minuta).
      ...(existing ? { expires_at: Math.floor(Date.now() / 1000) + 31 * 60 } : {}),
    })
    return Response.json({ url: session.url })
  } catch (error) {
    logOperationalEvent({ eventName: 'checkout_stripe_session_failed', userId: user.id, projectId: project.project_id, error }, 'error')
    return Response.json({ error: 'Plaćanje trenutno nije dostupno.' }, { status: 500 })
  }
}

function passNotSellable() {
  return Response.json({ error: 'Ovaj Pass uskoro stiže i trenutačno se ne prodaje.', code: 'pass_not_sellable' }, { status: 403 })
}

/**
 * Pass bez retka u katedra_pass_budgets (Lekta 0219) baza ne pušta do AI-ja, pa se ne smije ni naplatiti. pkgKey je isti
 * rječnik kao work_type. Tablicu čita samo service_role. Vraća odgovor ili null.
 */
async function refuseWithoutPassBudget({ userId, projectId, productKey }) {
  let result
  try {
    result = await createAdminClient().from('katedra_pass_budgets').select('work_type').eq('work_type', productKey).maybeSingle()
  } catch (error) {
    result = { error }
  }
  if (!result || result.error) {
    logOperationalEvent({ eventName: 'checkout_pass_budget_lookup_failed', userId, projectId, error: result?.error }, 'error')
    return Response.json({ error: 'Provjera Passa nije uspjela. Ništa nije naplaćeno; pokušaj ponovno.' }, { status: 503 })
  }
  if (result.data) return null
  logOperationalEvent({ eventName: 'checkout_pass_budget_missing', reason: productKey, userId, projectId }, 'error')
  return passNotSellable()
}

// Isti rok kao u Lekta 0227 (lock_paid_project): Stripe ponavlja događaj do tri dana, pa uplata bez Passa nakon četiri
// dana više ne drži projekt.
const ABANDONED_PAYMENT_MS = 4 * 24 * 3600 * 1000

/**
 * Ponovna kupnja za projekt koji je već imao Pass. Odbija se PRIJE naplate sve što bi webhook odbio nakon nje, da
 * student ne plati pa čeka povrat. Prva kupnja ne traži ništa novo od baze. Vraća odgovor ili null.
 */
async function checkRepurchase(supabase, { userId, projectId, productKey, topic, hasActivePass }) {
  const refuse = (error, status, code) => Response.json({ error, ...(code ? { code } : {}) }, { status })
  let lock = null
  if (process.env.KATEDRA_PROJECT_LOCKS_ENABLED === 'true') {
    const read = await readProjectLock(supabase, { userId, projectId })
    if (!read.ok) {
      logOperationalEvent({ eventName: 'checkout_project_lock_lookup_failed', userId, projectId, error: read.error }, 'error')
      return refuse('Provjera projekta nije uspjela.', 503)
    }
    lock = read.lock
  }
  if (!hasActivePass && !lock) return null

  let adminDb = null
  try {
    adminDb = createAdminClient()
  } catch (error) {
    logOperationalEvent({ eventName: 'checkout_admin_client_unavailable', userId, projectId, error }, 'error')
    return refuse('Provjera postojećeg Passa nije uspjela.', 503)
  }

  if (lock) {
    // Prethodna uplata je zaključala projekt, a njezin Pass još nije nastao: druga bi se uplata odmah vraćala.
    const { data: previous, error } = await supabase
      .from('entitlements')
      .select('id')
      .eq('user_id', userId)
      .eq('provider', 'stripe')
      .eq('order_id', lock.paymentId)
      .maybeSingle()
    if (error) return refuse('Provjera postojećeg Passa nije uspjela.', 503)
    const fresh = Date.now() - Date.parse(lock.lockedAt) < ABANDONED_PAYMENT_MS
    if (!previous && fresh && !(await isRefundedPayment(adminDb, lock.paymentId))) return refuse('Prethodna uplata za ovaj projekt još se obrađuje. Pričekaj nekoliko minuta.', 409, 'payment_processing')
  }

  const state = await readPassPurchaseState(adminDb, { userId, projectId })
  if (state === 'active' || (hasActivePass && state === 'missing')) return refuse('Ovaj projekt već ima aktivan Pass.', 409)
  if (state === 'missing') {
    return refuse('Ponovna kupnja Passa za isti projekt još nije dostupna. Ništa nije naplaćeno; javi se podršci.', 503, 'repurchase_unavailable')
  }
  if (state === 'unavailable') return refuse('Provjera postojećeg Passa nije uspjela.', 503)

  if (lock && (lock.productKey !== productKey || lock.topic !== topic)) {
    return refuse('Projekt je zaključan na temu i paket prve kupnje. Za drugi paket ili temu otvori novi projekt.', 409, 'project_locked')
  }
  return null
}
