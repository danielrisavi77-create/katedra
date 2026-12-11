import Link from 'next/link'
import { notFound } from 'next/navigation'

import { createClient } from '@/lib/supabase/server'
import { getDemoAccess, isDemoModeEnabled } from '@/lib/auth/demo-access'
import { getSellablePasses } from '@/lib/stripe/sellable-passes'
import { ThemeToggle } from '../theme-toggle'
import { DemoClient } from './demo-client'
import '../katedra-scoped.css'
import '../pisi/pisi.css'
import './demo.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Katedra demonstracija', robots: { index: false, follow: false } }

// Gard je na poslužitelju: iskljucen demo vraća 404 prije ikakvog upita o sesiji, a klijentski
// dio demonstracije šalje se samo potvrđenom računu prezentatora. Odbijeni zahtjevi ne dobivaju
// ni paket ni popis računa.
export default async function DemoPage() {
  if (!isDemoModeEnabled()) notFound()
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const access = getDemoAccess(user)
  if (access.status === 404) notFound()

  return (
    <div className="katedra-page demo-page">
      <main id="main-content" className="demo-wrap">
        <div className="demo-topbar">
          <p className="demo-label">Katedra / demonstracija za fakultete</p>
          <ThemeToggle />
        </div>
        {access.allowed ? <DemoIntro /> : <DemoDenied status={access.status} />}
        {access.allowed && <DemoClient sellablePasses={getSellablePasses()} />}
      </main>
    </div>
  )
}

function DemoIntro() {
  return (
    <header className="demo-header">
      <h1>Demonstracija pisanja rada</h1>
      <p className="demo-reading">Odaberi fakultet, studij, vrstu rada i temu. Katedra planira i piše rad uživo prema pravilima odabranog fakulteta, a na kraju pokazuje što je nastalo i složi Word prema predlošku fakulteta.</p>
      <section className="demo-billing" aria-labelledby="demo-billing-title">
        <h2 id="demo-billing-title" className="demo-label">Naplata</h2>
        <p>{'Demonstracija stvara pravi projekt na računu prezentatora, s nazivom koji počinje s "DEMO".'} Pisanje se naplaćuje normalno, kao i svaki drugi rad: s Passa projekta ili iz novčanika računa. Demo način rada ne daje besplatno pisanje.</p>
        <p>{'Pass je vezan uz jedan projekt, a svaka nova demonstracija stvara novi projekt. Kupnja Passa vodi na plaćanje i vraća u radni prostor; nakon kupnje otvori /demo i odaberi "Nastavi demo projekt", pa se pisanje nastavlja na istom projektu s kupljenim Passom.'}</p>
      </section>
    </header>
  )
}

function DemoDenied({ status }) {
  if (status === 401) {
    return (
      <section className="demo-denied" role="alert" data-status="401">
        <h1>Prijavi se</h1>
        <p>Demonstracija je dostupna samo prijavljenim računima prezentatora.</p>
        <Link className="demo-btn is-primary" href="/prijava?redirect=%2Fdemo">Prijava</Link>
      </section>
    )
  }
  return (
    <section className="demo-denied" role="alert" data-status="403">
      <h1>Nemaš pristup demonstraciji</h1>
      <p>Ovaj račun nije na popisu prezentatora ili e-mail adresa još nije potvrđena.</p>
      <Link className="demo-btn" href="/pisi">Natrag na Katedru</Link>
    </section>
  )
}
