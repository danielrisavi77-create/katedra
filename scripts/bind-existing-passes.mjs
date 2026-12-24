// @ts-check
// Jednokratno, SAMO VLASNIK: poveži Passove kupljene prije Lekta 0227 (order_id = cs_...) s njihovim
// PaymentIntentom, da ih povrat ili spor ugasi i kad stigne samo oznaka pi_.
//   node scripts/bind-existing-passes.mjs            suhi rad: samo čita bazu i Stripe
//   node scripts/bind-existing-passes.mjs --apply    upisuje vezu (idempotentno), ništa ne gasi
// Traži SUPABASE_URL ili NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY i STRIPE_SECRET_KEY u okolini. Tajne ne ispisuje.
import { pathToFileURL } from 'node:url'

const PAGE = 500

/**
 * @param {{ db: any, stripe: any, apply: boolean, log?: (line: string) => void }} input
 */
export async function bindExistingPasses({ db, stripe, apply, log = console.log }) {
  const summary = { passes: 0, bound: 0, wouldBind: 0, needsReview: 0, failed: 0 }
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('entitlements')
      .select('order_id, status, product_id, academic_project_id')
      .eq('provider', 'stripe')
      .like('order_id', 'cs_%')
      .order('order_id')
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`Čitanje Passova nije uspjelo: ${error.code ?? 'nepoznato'}`)
    for (const row of data) {
      if (row.product_id ? !row.product_id.startsWith('katedra_pass_') : !row.academic_project_id) continue
      summary.passes += 1
      let intent
      try {
        intent = (await stripe.checkout.sessions.retrieve(row.order_id, { expand: ['payment_intent.latest_charge'] })).payment_intent
      } catch {
        summary.failed += 1
        log(`GREŠKA ${row.order_id}: Stripe ne vraća sesiju`)
        continue
      }
      if (!intent?.id) {
        summary.needsReview += 1
        log(`PREGLED ${row.order_id}: sesija nema PaymentIntent`)
        continue
      }
      const charge = intent.latest_charge
      if (row.status === 'active' && (charge?.refunded === true || charge?.disputed === true)) {
        summary.needsReview += 1
        log(`PREGLED ${row.order_id}: Pass je aktivan, a uplata je ${charge.refunded ? 'vraćena' : 'osporena'}`)
      }
      if (!apply) { summary.wouldBind += 1; continue }
      const bound = await db.rpc('katedra_bind_pass_payment', { p_session_id: row.order_id, p_payment_intent_id: intent.id })
      if (bound.error || !bound.data?.status) {
        summary.failed += 1
        log(`GREŠKA ${row.order_id}: ${bound.error?.code ?? 'nepoznat odgovor baze'}`)
      } else summary.bound += 1
    }
    if (data.length < PAGE) return summary
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  const { SUPABASE_SERVICE_ROLE_KEY: key, STRIPE_SECRET_KEY: stripeKey } = process.env
  if (!url || !key || !stripeKey) {
    console.error('Nedostaje SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ili STRIPE_SECRET_KEY.')
    process.exit(2)
  }
  const [{ createClient }, { default: Stripe }] = await Promise.all([import('@supabase/supabase-js'), import('stripe')])
  const apply = process.argv.includes('--apply')
  const summary = await bindExistingPasses({ db: createClient(url, key, { auth: { persistSession: false } }), stripe: new Stripe(stripeKey), apply })
  console.log(`${apply ? 'UPISANO' : 'SUHI RAD'} ${JSON.stringify(summary)}`)
  if (summary.failed) process.exit(1)
}
