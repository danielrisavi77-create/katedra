import Link from 'next/link'
import { ThemeToggle } from '../theme-toggle'
import { LegalDraftBanner } from '../legal-draft-banner'
import '../katedra-scoped.css'
import '../legal.css'
import { isBillingRpcContractEnabled } from '../../lib/ai/billing-rpc-contract.mjs'

export const metadata = {
  title: 'Otkaži pretplatu — Katedra',
}

// Čita se pri svakom zahtjevu: bez ovoga bi se env vrijednosti zamrznule pri buildu.
export const dynamic = 'force-dynamic'

// Poveznica se prikazuje samo kad je uključen postojeći billing ugovor (isto stanje koje
// otključava checkout) I kad je podešena adresa Stripe portala. Stranica nikad ne poziva Stripe.
function resolvePortalUrl(env = process.env) {
  if (!isBillingRpcContractEnabled(env)) return null
  const raw = env.KATEDRA_STRIPE_PORTAL_URL
  if (typeof raw !== 'string') return null
  try {
    const url = new URL(raw.trim())
    return url.protocol === 'https:' && url.hostname === 'billing.stripe.com' ? url.toString() : null
  } catch {
    return null
  }
}

export default function OtkaziPretplatuPage() {
  const portalUrl = resolvePortalUrl()
  return (
    <div className="katedra-page legal-page" data-skin="kreda">
      <div className="wrap legal-shell">
        <header className="legal-header">
          <Link href="/" className="legal-brand">
            <div className="logo-badge">K</div>
            <div>
              <strong className="legal-brand-title">Katedra</strong>
              <span className="legal-brand-subtitle">Od teme do obrane</span>
            </div>
          </Link>
          <div className="legal-header-actions"><ThemeToggle /><Link href="/pisi" className="legal-header-action">Otvori aplikaciju</Link></div>
        </header>

        <main className="legal-main" id="main-content">
        <div className="legal-hero">
          <p className="legal-kicker">Dokument · Otkazivanje</p>
          <h1 className="legal-title">Otkaži pretplatu</h1>
          <p className="legal-meta">NACRT – čeka pravnu provjeru. Zadnje ažurirano: [DATUM]. Vrijedi za uslugu Katedra dostupnu na katedra.hr.</p>
        </div>

        <LegalDraftBanner>Stranica ne uključuje naplatu: poveznica na Stripe portal prikazuje se tek kad je uključen postojeći billing ugovor i podešena adresa portala.</LegalDraftBanner>

        <Link href="/pisi" className="legal-back">← Natrag na Katedru</Link>

        <nav className="legal-toc" aria-labelledby="legal-toc-title">
          <p id="legal-toc-title" className="legal-toc-title">Sadržaj</p>
          <ol>
            <li><a href="#s1">1. Što se otkazuje</a></li>
            <li><a href="#s2">2. Kako otkazati</a></li>
            <li><a href="#s3">3. Odustajanje od kupnje u 14 dana</a></li>
            <li><a href="#s4">4. Što se događa s tvojim podacima</a></li>
            <li><a href="#s5">5. Kontakt</a></li>
          </ol>
        </nav>

        <div className="panel legal-document">
          <h2 id="s1">1. Što se otkazuje</h2>
          <p>
            Katedra trenutačno prodaje samo <b>Passove</b>: jednokratno plaćanje za jedan projekt,
            bez automatske obnove. Ako si kupio/la samo Pass, nemaš pretplatu koju bi trebalo
            otkazati i ništa se više neće naplatiti.
          </p>
          <p>
            Ova stranica postoji da bi postupak bio jasan i prije nego što se uvede ikakva
            ponavljajuća naplata. [PRODUKT: ako se pretplata ne uvodi, vlasnik može odlučiti
            ukloniti ovu stranicu.]
          </p>

          <h2 id="s2">2. Kako otkazati</h2>
          {portalUrl ? (
            <>
              <p>
                Pretplatu otkazuješ u Stripeovom portalu za kupce: pregled naplata, promjena
                načina plaćanja i otkazivanje. Otkazivanje stupa na snagu prema uvjetima koje vidiš
                u portalu.
              </p>
              <p>
                <a className="legal-header-action" href={portalUrl} target="_blank" rel="noopener noreferrer">Otvori Stripe portal (otvara se u novoj kartici)</a>
              </p>
            </>
          ) : (
            <>
              <p>
                Portal za upravljanje naplatom trenutačno nije uključen jer pretplate nisu u
                prodaji. Ako smatraš da ti je nešto naplaćeno ili želiš otkazati, napiši na{' '}
                <a href="mailto:podrska@katedra.hr">podrska@katedra.hr</a> s e-mail adresom računa i
                zaprimit ćemo zahtjev bez odgađanja.
              </p>
            </>
          )}
          <p>
            Prije otkazivanja možeš preuzeti svoje podatke na stranici{' '}
            <Link href="/racun">Moj račun</Link>.
          </p>

          <h2 id="s3">3. Odustajanje od kupnje u 14 dana</h2>
          <p>
            Otkazivanje buduće naplate nije isto što i pravo na odustajanje od ugovora. Kao
            potrošač možeš u roku od 14 dana od sklapanja ugovora odustati bez navođenja razloga,
            osim ako si pri kupnji izričito zatražio/la da usluga počne odmah i potvrdio/la da time
            gubiš pravo na odustajanje kad je usluga u potpunosti izvršena. Zahtjev podnosiš gumbom
            &bdquo;Jednostrani raskid ugovora&rdquo; na stranici <Link href="/racun">Moj račun</Link>;
            potvrdu s vremenom primitka dobivaš e-mailom. Pojedinosti su u{' '}
            <Link href="/uvjeti">Uvjetima korištenja (odjeljak 5)</Link>.
          </p>

          <h2 id="s4">4. Što se događa s tvojim podacima</h2>
          <ul>
            <li>Otkazivanje samo ne briše račun ni rukopis. Rukopis je na tvom uređaju.</li>
            <li>Privremene privatne kopije rukopisa i materijala brišemo najkasnije 30 dana nakon tvoje zadnje aktivnosti, a odmah kad povučeš pristanak.</li>
            <li>Račun i podatke možeš obrisati na stranici Moj račun. Računovodstvene podatke o transakcijama zakonski čuvamo najmanje 11 godina.</li>
          </ul>
          <p>Detalji: <Link href="/privatnost">Politika privatnosti</Link>.</p>

          <h2 id="s5">5. Kontakt</h2>
          <p>[NAZIV TVRTKE], OIB [OIB], [ADRESA], e-mail: <a href="mailto:podrska@katedra.hr">podrska@katedra.hr</a></p>
        </div>

        <p className="legal-footer-links">
          <Link href="/uvjeti">Uvjeti korištenja</Link>{' '}
          <Link href="/privatnost">Politika privatnosti</Link>
        </p>
        </main>
      </div>
    </div>
  )
}
