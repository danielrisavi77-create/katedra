// ============================================================
// KATEDRA — Stripe webhook: uplata → Project Pass entitlement + interni wallet
// Stripe dashboard → Webhooks → endpoint: /api/webhook
// event: checkout.session.completed
//
// Audit 4: uplata prvenstveno granta ENTITLEMENT (pravi Pass, vezan uz
// academic_project_id, otključava Katedru i Lektu za taj projekt) i tek
// SEKUNDARNO puni katedra_wallets kao interni AI-compute spend-guard/hard cap
// — wallet balance više nije primarni proizvod, entitlement jest.
//
// Faza 1 stavka 3 — insert shape VERIFICIRAN izravno protiv Lekta repozitorija
// (danielrisavi77-create/Lekta), ne pretpostavljen:
// - supabase/migrations/0001_monetization.sql: entitlements ima
//   (user_id, work_type, slots_total, status, order_id, provider,
//   purchase_expires_at) — work_type CHECK ('seminarski'|'zavrsni'|
//   'diplomski'|'doktorski'), unique(provider, order_id) za idempotenciju.
//   NEMA scope/capabilities/source_product_id kolona (stariji Katedra kod je
//   na te kolone pisao — svaka bi kupnja pukla na insertu).
// - supabase/migrations/0002_products_catalog.sql: entitlements.product_id
//   je NULLABLE FK na products(id). Lekta katalog nema SKU za Katedrin
//   bundlani "Pass" (ima samo slot_*/bundle_*/pass_semestralni pojedinačne
//   Lekta provjere) — zato product_id ostaje null dok se katalog ne uskladi
//   (zaseban, poslovni dogovor s Lekta stranom, ne nešto što ovaj webhook
//   smije sam izmisliti).
// - supabase/migrations/0035_academic_suite_foundation.sql:
//   entitlements.academic_project_id (uuid, nullable FK na
//   academic_projects.id) + trigger koji odbija insert ako project
//   pripada drugom korisniku.
// - supabase/functions/webhook-mor/index.ts + src/report/webhook.ts
//   (buildEntitlementInsert): Lekta svoj webhook radi identičnim obrascem
//   (service-role insert direktno u entitlements) — insert-pa-uhvati-23505
//   umjesto SELECT-prije-INSERT race-a, repliciran ovdje.
// - src/report/slot-logic.ts: 1 slot = 1 rad, re-check ISTOG otiska u istom
//   prozoru je besplatan — poklapa se točno s "Lekta re-checkovi u Passu
//   slobodno neograničeni" (VIZIJA.md), pa slots_total=1 po Pass kupnji.
//
// Idempotencija: katedra_topups.stripe_session_id je UNIQUE, a katedra_grant
// RPC radi "on conflict do nothing" na toj koloni za wallet dio. Za
// entitlements idempotencija dolazi iz stvarnog unique(provider, order_id)
// constrainta (provider='stripe', order_id=Stripe session id) — insert pa
// Nakon 23505 potvrdi identitet postojeće kupnje prije wallet dijela.
// ============================================================
import { getStripe } from '@/lib/stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import { getKatedraPackage, PURCHASE_WINDOW_DAYS } from '@/lib/stripe/catalog'
import { validateCheckoutConfirmation } from '../../../lib/stripe/checkout-validation.js'
import { refundDuplicateProjectPass } from '../../../lib/stripe/duplicate-refund.js'
import { isSameStripeEntitlementPurchase, readRecordedPurchase } from '../../../lib/stripe/entitlement-replay'
import { katedraPassProductFilter, katedraPassProductId } from '../../../lib/katedra-pass-catalog.js'
import { lockPaidProject, readProjectLock } from '../../../lib/academic-suite/project-lock'
import { getRequestId, withRequestId } from '../../../lib/observability/request-id.js'
import { JSON_BODY_LIMITS, readTextBody } from '@/lib/http/json-body.js'
import { logOperationalEvent } from '../../../lib/observability/operational-events'
import { readWithdrawalWaiverMetadata } from '../../../lib/stripe/withdrawal-waiver.js'
import { sendPurchaseConfirmation } from '../../../lib/stripe/purchase-confirmation.js'
import { isBillingRpcContractEnabled } from '../../../lib/ai/billing-rpc-contract.mjs'
import { bindPassPayment, readPassPurchaseState, revokePass } from '../../../lib/stripe/pass-contract.js'
import { handlePassRevocation, isPassRevocationEvent } from '../../../lib/stripe/pass-revocation.js'

// purchaseWindowDays: koliko dugo Pass vrijedi za trošenje slota, po tipu
// rada — diplomski/zavrsni radovi traju dulje od seminarskih, pa dulji
// prozor. Lektin vlastiti katalog ide 90-180 dana za usporedive tipove
// (supabase/migrations/0002_products_catalog.sql); Katedrin Pass je
// namjerno velikodušniji jer pokriva cijeli proces, ne samo jednu provjeru.
// Stripe sam ponavlja do tri dana. Stariji ponovljeni događaj je ručno poslan, a Resend svoj ključ pamti samo
// 24 sata, pa bi kupac dobio drugu potvrdu iste kupnje.
const CONFIRMATION_REPLAY_MS = 4 * 24 * 3600 * 1000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req) {
  return withRequestId(await handlePOST(req), getRequestId(req))
}

async function handlePOST(req) {
  const sig = req.headers.get('stripe-signature')
  if (!sig) return new Response('no signature', { status: 400 })

  const stripe = getStripe()

  let event
  const rawBody = await readTextBody(req, JSON_BODY_LIMITS.webhook)
  if (!rawBody.ok) return new Response(rawBody.status === 413 ? 'payload too large' : 'bad payload', { status: rawBody.status })
  try {
    event = stripe.webhooks.constructEvent(
      rawBody.value,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET,
    )
  } catch {
    return new Response('bad signature', { status: 400 })
  }

  if (isPassRevocationEvent(event)) {
    const outcome = await handlePassRevocation({ event, stripe, createDb: createAdminClient })
    return new Response(outcome.text, { status: outcome.status })
  }

  const isPaidCheckoutEvent = event.type === 'checkout.session.completed'
    || event.type === 'checkout.session.async_payment_succeeded'
  if (isPaidCheckoutEvent) {
    const s = event.data.object
    if (s.mode === 'payment') {
      const projectLocksEnabled = process.env.KATEDRA_PROJECT_LOCKS_ENABLED === 'true'
      if (process.env.NODE_ENV === 'production' && !projectLocksEnabled) {
        console.error(JSON.stringify({ eventName: 'webhook_project_lock_contract_unavailable', sessionId: s.id }))
        return new Response('project lock contract unavailable', { status: 503 })
      }
      if (process.env.NODE_ENV === 'production' && !isBillingRpcContractEnabled()) {
        console.error(JSON.stringify({ eventName: 'webhook_billing_contract_unavailable', sessionId: s.id }))
        return new Response('billing contract unavailable', { status: 503 })
      }
      const userId = s.metadata?.user_id
      const projectId = s.metadata?.academic_project_id
      const productKey = s.metadata?.product_key
      const metadataProductId = s.metadata?.product_id
      const tokens = Number(s.metadata?.tokens ?? 0)
      const amount = Number(s.metadata?.amount_eur ?? 0)

      if (s.payment_status !== 'paid') return new Response('ignored')
      // Odavde je novac naplaćen: svaka uplata za Katedrin Pass završava Passom, povratom ili 5xx koji Stripe
      // ponavlja. Isti Stripe račun može nositi i tuđe uplate (npr. Lektine); one se ne diraju.
      if (!String(metadataProductId ?? '').startsWith('katedra_pass_') && !getKatedraPackage(productKey)) {
        logOperationalEvent({ eventName: 'foreign_paid_session_ignored', sessionId: s.id })
        return new Response('ignored')
      }
      {
         let db
         try {
           db = createAdminClient()
         } catch (error) {
           logOperationalEvent({
             eventName: 'webhook_admin_client_unavailable',
             sessionId: s.id,
             error,
           }, 'error')
           return new Response('billing storage unavailable', { status: 503 })
         }

         if (!userId || !UUID_RE.test(projectId || '')) {
           // Bez korisnika i projekta knjiga povrata ne može zabilježiti povrat: ostaje vidljivo i ponavlja se.
           logOperationalEvent({ eventName: 'paid_session_identity_missing', outcome: 'manual_review_required', sessionId: s.id, userId, projectId }, 'error')
           return new Response('paid session identity missing', { status: 500 })
         }

         const pkg = getKatedraPackage(productKey)
         const windowDays = PURCHASE_WINDOW_DAYS[productKey]
         const productId = katedraPassProductId(productKey)
         const waiver = readWithdrawalWaiverMetadata(s.metadata)

         // Pass za ovu sesiju već je dodijeljen: dovrši i potvrdi, prije ijedne odluke o povratu. Gledaju se podaci
         // iz same sesije, ne današnji katalog: promjena cijene ne smije staru kupnju pretvoriti u povrat.
         const purchase = { userId, projectId, sessionId: s.id, productId: metadataProductId, workType: productKey }
         const settle = async ({ active }) => await settlePurchase({ db, event, session: s, pkg, productKey, userId, projectId, tokens, amount, waiver, windowDays, replayed: true, active })
           ?? new Response('ok')
         const recorded = await readRecordedPurchase(db, purchase)
         if (recorded.state === 'unavailable' || recorded.state === 'conflict') {
           logOperationalEvent({ eventName: 'entitlement_replay_unverified', reason: recorded.state, sessionId: s.id, userId, projectId }, 'error')
           return new Response('entitlement reconciliation pending', { status: 500 })
         }
         if (recorded.state === 'same' && recorded.active) {
           // Istodobna isporuka mogla je vratiti novac, a gašenje joj je palo: bez ovoga bi Pass ostao uz vraćen novac.
           const prior = await db.rpc('read_katedra_pass_refund', { p_session_id: s.id })
           if (prior.error && prior.error.code !== 'PGRST202') return new Response('refund state unavailable', { status: 500 })
           if (!prior.error && ['pending', 'succeeded'].includes(prior.data?.status)) {
             const paymentIntentId = typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id
             const revoked = await revokePass(db, { sessionId: s.id, paymentIntentId, reason: 'refund' })
             return new Response(revoked === 'unavailable' ? 'pass revocation failed' : 'ok', { status: revoked === 'unavailable' ? 500 : 200 })
           }
         }
         if (recorded.state === 'same') return await settle(recorded)

         // Povrat i Pass iste uplate isključuju se: istodobna isporuka mogla je dodijeliti Pass, a događaj povrata
         // možda nije uključen u Stripeu. Neuspjelo gašenje vraća 5xx, pa Stripe ponavlja.
         const refundPayment = async (input) => {
           const refund = await refundDuplicateProjectPass(stripe, input, db)
           const paymentIntentId = typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id
           if (refund.ok && await revokePass(db, { sessionId: s.id, paymentIntentId, reason: 'refund' }) === 'unavailable') return { ok: false, reason: 'pass_revocation_failed' }
           return refund
         }
         const refundUndeliverable = async (reason) => {
           const refund = await refundPayment({
             sessionId: s.id, paymentIntent: s.payment_intent, userId, projectId, amount: s.amount_total, currency: s.currency,
           })
           logOperationalEvent({
             eventName: refund.ok ? 'undeliverable_payment_refunded' : 'undeliverable_payment_refund_pending',
             reason: refund.ok ? reason : `${reason}:${refund.reason}`, sessionId: s.id, userId, projectId,
           }, 'error')
           return new Response(refund.ok ? 'ok' : 'undeliverable refund pending', { status: refund.ok ? 200 : 500 })
         }

         if (!pkg || !windowDays || !productId || s.metadata?.product_id !== pkg.productId || tokens !== pkg.tokens || amount !== pkg.eur
           || s.currency !== 'eur' || s.amount_total !== Math.round(pkg.eur * 100)) return refundUndeliverable('catalog_mismatch')
         // EU/ZZP: bez dokaza izričitog zahtjeva za trenutnu isporuku i potvrde gubitka prava na odustajanje
         // (checkout ga upisuje u metadata) Pass se NE dodjeljuje, nego se novac vraća.
         if (!waiver.ok) return refundUndeliverable(waiver.reason)

         const { data: project, error: projectError } = await db
           .from('katedra_projects')
           .select('user_id, project_id, work_type_canonical, topic')
           .eq('user_id', userId)
           .eq('project_id', projectId)
           .maybeSingle()
         if (projectError) {
           logOperationalEvent({ eventName: 'paid_session_project_lookup_failed', sessionId: s.id, userId, projectId, error: projectError }, 'error')
           return new Response('project lookup failed', { status: 500 })
         }
         // Student je između naplate i dodjele obrisao projekt ili mu promijenio vrstu rada: ovaj paket nema gdje vrijediti.
         if (!project) return refundUndeliverable('project_missing')
         if (project.work_type_canonical !== pkg.workType) return refundUndeliverable('work_type_changed')

         // Promijenjena tema ne poništava kupnju: zaključava se tema koju projekt ima sada, jer bi zaključavanje
         // stare studentu trajno blokiralo spremanje projekta.
         const topic = String(project.topic || '').trim() || String(s.metadata?.topic || '').trim()
         // katedra_projects je kopija bez stranog ključa: ostaje i kad je sam projekt (academic_projects) obrisan, a brava
         // ga tada trajno odbija s 42501. Isti kod znači i krivu ulogu, pa o povratu odlučuje čitanje projekta.
         const projectDeleted = async () => {
           const { data: canonical, error: canonicalError } = await db.from('academic_projects')
             .select('id, deleted_at').eq('id', projectId).eq('user_id', userId).maybeSingle()
           return !canonicalError && (!canonical || Boolean(canonical.deleted_at))
         }
         const lockFailed = async (lockResult) => {
           if (lockResult.code === '42501' && await projectDeleted()) return refundUndeliverable('project_missing')
           logOperationalEvent({ eventName: 'paid_project_lock_failed', sessionId: s.id, userId, projectId, error: lockResult.error }, 'error')
           return new Response('project lock failed', { status: 500 })
         }
         if (projectLocksEnabled) {
           const confirmation = validateCheckoutConfirmation({
             topic,
             projectTopic: project.topic,
             lockConfirmation: s.metadata?.lock_confirmation === 'true',
           })
           if (!confirmation.ok) return refundUndeliverable('lock_confirmation_invalid')
         }

         // A recorded refund remains authoritative even if the original Pass has expired.
         const refundState = await db.rpc('read_katedra_pass_refund', { p_session_id: s.id })
         // Baza bez Lekta 0221 nema knjigu povrata: tada odlučuje povijest povrata u Stripeu, niže.
         const refundLedgerMissing = refundState.error?.code === 'PGRST202'
         if (refundLedgerMissing) logOperationalEvent({ eventName: 'refund_ledger_contract_missing', sessionId: s.id, userId, projectId }, 'error')
         else if (refundState.error || refundState.data === undefined) return new Response('refund state unavailable', { status: 500 })
         let hasPriorRefund = !refundLedgerMissing && refundState.data !== null
         if (!hasPriorRefund) {
           // Refunds created before the ledger rollout must also prevent a new grant.
           const paymentIntentId = typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id
           if (!paymentIntentId) return new Response('refund history unavailable', { status: 500 })
           try {
             const history = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 1 }, { timeout: 10_000, maxNetworkRetries: 0 })
             if (!Array.isArray(history?.data) || typeof history.has_more !== 'boolean'
               || (history.has_more && !history.data.length)) return new Response('refund history unavailable', { status: 500 })
             hasPriorRefund = history.data.length > 0
           } catch { return new Response('refund history unavailable', { status: 500 }) }
         }
         if (hasPriorRefund) {
           const refund = await refundPayment({
             sessionId: s.id, paymentIntent: s.payment_intent, userId, projectId, amount: s.amount_total, currency: s.currency,
           })
           return new Response(refund.ok ? 'ok' : 'duplicate refund pending', { status: refund.ok ? 200 : 500 })
         }

         // Checkout performs the same check optimistically, but Stripe can
         // deliver two paid sessions created by concurrent tabs. A different
         // active Pass for the same project must not receive another
         // entitlement or wallet grant. The Lekta-side unique/RPC contract
         // remains the atomic authority; this query is defense in depth and
         // gives the webhook a safe sequential retry behavior.
         const { data: activePass, error: activePassError } = await db
           .from('entitlements')
           .select('id, order_id')
           .eq('user_id', userId)
           .eq('academic_project_id', projectId)
           .eq('provider', 'stripe')
           .or(katedraPassProductFilter())
           .eq('status', 'active')
           .gt('purchase_expires_at', new Date().toISOString())
           .limit(1)
           .maybeSingle()
         if (activePassError) {
           logOperationalEvent({ eventName: 'active_project_pass_lookup_failed', sessionId: s.id, userId, projectId, error: activePassError }, 'error')
           return new Response('active pass lookup failed', { status: 500 })
         }
         // Potrošen Pass smije se dokupiti (odluka vlasnika 2026-12-12: proračuni se zbrajaju). Baza bez Lekta
         // 0227 to ne zna reći, pa ondje druga uplata uz aktivan Pass ostaje dvostruka i vraća se.
         const otherPass = activePass && activePass.order_id !== s.id
         const purchaseState = otherPass ? await readPassPurchaseState(db, { userId, projectId }) : 'none'
         if (purchaseState === 'unavailable') {
           // Baza stanje ne daje ni za obrisan projekt, a ta uplata nema gdje vrijediti.
           if (await projectDeleted()) return refundUndeliverable('project_missing')
           return new Response('pass purchase state unavailable', { status: 500 })
         }
         if (otherPass && (purchaseState === 'active' || purchaseState === 'missing')) {
           // Stripe isti događaj može dostaviti dvaput: 'active' može značiti da je druga isporuka upravo dodijelila
           // baš ovaj Pass. Bez ovog čitanja student bi dobio povrat i izgubio Pass koji je kupio.
           const granted = await readRecordedPurchase(db, purchase)
           if (granted.state === 'same') return await settle(granted)
           if (granted.state !== 'none') return new Response('entitlement reconciliation pending', { status: 500 })
           const refund = await refundPayment({
             sessionId: s.id,
             paymentIntent: s.payment_intent,
             userId, projectId, amount: s.amount_total, currency: s.currency,
           })
           if (!refund.ok) {
             console.error(JSON.stringify({
               eventName: 'duplicate_project_pass_reconciliation_pending',
               sessionId: s.id,
               existingOrderId: activePass.order_id,
               userId,
               projectId,
               reason: refund.reason,
             }))
             return new Response('duplicate refund pending', { status: 500 })
           }
           console.log(JSON.stringify({
             eventName: 'duplicate_project_pass_refunded',
             sessionId: s.id,
             existingOrderId: activePass.order_id,
             refundId: refund.refundId,
             userId,
             projectId,
           }))
           return new Response('ok')
         }
         if (projectLocksEnabled) {
           const existingLock = await readProjectLock(db, { userId, projectId })
           if (!existingLock.ok) {
             logOperationalEvent({ eventName: 'paid_project_lock_read_failed', sessionId: s.id, userId, projectId, error: existingLock.error }, 'error')
             return new Response('project lock read failed', { status: 500 })
           }
           if (existingLock.lock) {
             const samePayment = existingLock.lock.paymentId === s.id
             const sameProject = existingLock.lock.projectId === projectId
             const samePurchase = existingLock.lock.topic === topic
               && existingLock.lock.workType === productKey
               && existingLock.lock.productKey === productKey
             let takenOver = samePayment && sameProject && samePurchase
             if (!takenOver && sameProject && samePurchase) {
               // Istekao, vraćen ili potrošen Pass prepušta projekt novoj uplati; o tome odlučuje baza pod bravom.
               const lockResult = await lockPaidProject(db, {
                 userId, projectId, topic, workType: productKey, productKey, paymentId: s.id, lockedAt: new Date().toISOString(),
               })
               takenOver = lockResult.ok
               if (!lockResult.ok && lockResult.code !== '23514' && lockResult.code !== '23505') return await lockFailed(lockResult)
             }
             if (!takenOver) {
               const refund = await refundPayment({
                 sessionId: s.id,
                 paymentIntent: s.payment_intent,
                 userId, projectId, amount: s.amount_total, currency: s.currency,
               })
               if (!refund.ok) {
                 console.error(JSON.stringify({
                   eventName: 'duplicate_project_lock_reconciliation_pending',
                   sessionId: s.id,
                   existingPaymentId: existingLock.lock.paymentId,
                   userId,
                   projectId,
                   reason: refund.reason,
                 }))
                 return new Response('duplicate lock refund pending', { status: 500 })
               }
               console.log(JSON.stringify({
                 eventName: 'duplicate_project_lock_refunded',
                 sessionId: s.id,
                 existingPaymentId: existingLock.lock.paymentId,
                 refundId: refund.refundId,
                 userId,
                 projectId,
               }))
               return new Response('ok')
             }
           } else {
             const lockResult = await lockPaidProject(db, {
               userId,
               projectId,
               topic,
               workType: productKey,
               productKey,
               paymentId: s.id,
               lockedAt: new Date().toISOString(),
             })
             if (!lockResult.ok) return await lockFailed(lockResult)
           }
         }

         const { error: insertError } = await db.from('entitlements').insert({
          user_id: userId,
          work_type: productKey, // 'seminarski'|'zavrsni'|'diplomski' — isti rječnik kao entitlements.work_type CHECK
          slots_total: 1,        // 1 Pass = 1 rad; re-check istog otiska je besplatan (src/report/slot-logic.ts)
          product_id: productId,
          order_id: s.id,        // Stripe session id — jedinstven, nosi unique(provider, order_id) idempotenciju
          provider: 'stripe',
          purchase_expires_at: new Date(Date.now() + windowDays * 24 * 3600 * 1000).toISOString(),
          academic_project_id: UUID_RE.test(projectId) ? projectId : null,
        })
        // A unique conflict can involve another constraint or purchase. Prove
        // the exact session identity before continuing the idempotent grant.
        if (insertError?.code === '23505' && !await isSameStripeEntitlementPurchase(db, {
          userId, projectId, sessionId: s.id, productId, workType: productKey,
        })) {
          logOperationalEvent({ eventName: 'entitlement_replay_unverified', sessionId: s.id, userId, projectId }, 'error')
          return new Response('entitlement reconciliation pending', { status: 500 })
        }
        if (insertError && insertError.code !== '23505') {
          logOperationalEvent({ eventName: 'entitlement_grant_failed', sessionId: s.id, userId, projectId, error: insertError }, 'error')
          return new Response('entitlement grant failed', { status: 500 }) // Stripe će retry-ati
        }

        const settled = await settlePurchase({ db, event, session: s, pkg, productKey, userId, projectId, tokens, amount, waiver, windowDays })
        if (settled) return settled
      }
    }
  }

  return new Response('ok')
}

/**
 * Veza sesije i PaymentIntenta, tokeni i potvrda kupnje. Svaki korak je idempotentan, pa isti put završava i
 * prekinutu i ponovljenu isporuku. Vraća odgovor samo kad webhook ne smije nastaviti, inače null.
 */
async function settlePurchase({ db, event, session, pkg, productKey, userId, projectId, tokens, amount, waiver, windowDays, replayed = false, active = true }) {
  const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id
  if (paymentIntentId) {
    const bound = await bindPassPayment(db, { sessionId: session.id, paymentIntentId })
    if (bound === 'unavailable') return new Response('pass payment binding failed', { status: 500 })
    // Povrat ili spor stigao je prije dodjele: baza je Pass već ugasila.
    if (bound === 'revoked' || bound === 'already_revoked') return new Response('ok')
  }
  // Vraćen Pass dobiva vezu, ali ne i tokene; baza bez Lekta 0227 to ne javlja sama.
  if (!active) return new Response('ok')

  // 2) Interni AI-compute spend-guard (wallet) — nepromijenjeni mehanizam,
  // samo više nije primarni proizvod korisniku.
  const { error: walletError } = await db.rpc('katedra_grant', {
    p_user: userId,
    p_tokens: tokens,
    p_session: session.id,    // idempotencija — ista sesija prolazi samo jednom
    p_amount: amount,
  })
  if (walletError) {
    logOperationalEvent({ eventName: 'katedra_grant_failed', sessionId: session.id, userId, projectId, error: walletError }, 'error')
    return new Response('grant failed', { status: 500 }) // Stripe će retry-ati
  }

  // SharedAnalyticsEvent shape (lib/academic-suite/contracts.ts) bez backend
  // sinka — nova events tablica ide kroz Lekta migraciju prvo (CLAUDE.md
  // "Database authority rule"). Do tada strukturirani function log ostaje
  // jedini trag; trivijalno zamjenjivo INSERT-om kad tablica postoji.
  console.log(JSON.stringify({
    eventName: 'purchase_completed', occurredAt: new Date().toISOString(),
    userId, projectId, app: 'katedra',
    properties: { productKey, tokens, amountEur: amount, stripeSessionId: session.id },
  }))

  // Potvrda ugovora na trajnom mediju (Direktiva 2011/83/EU čl. 8(7)).
  // Šalje se i pri ponovljenoj isporuci (npr. nakon 500 na walletu) —
  // Resend idempotencyKey po sesiji sprječava drugi e-mail. Nikad ne
  // ruši webhook: Pass je već dodijeljen.
  const ageMs = Date.now() - (Number(event.created) || 0) * 1000
  if (replayed && ageMs > CONFIRMATION_REPLAY_MS) return null
  // Ponovljena stara kupnja čiji paket više nije u katalogu: potvrda s današnjim podacima bila bi netočna.
  if (!pkg || !windowDays || !waiver.ok) return null
  try {
    await sendPurchaseConfirmation({
      to: session.customer_details?.email ?? session.customer_email,
      userId,
      projectId,
      sessionId: session.id,
      passName: pkg.name,
      amountTotal: session.amount_total,
      currency: session.currency,
      paidAt: new Date((Number(event.created) || Math.floor(Date.now() / 1000)) * 1000),
      waiver,
      windowDays,
    })
  } catch (error) {
    logOperationalEvent({ eventName: 'purchase_confirmation_email_failed', sessionId: session.id, userId, projectId, error }, 'error')
  }
  return null
}
