import Link from 'next/link'
import './katedra-scoped.css'
import './landing.css'
import LandingMotion from './landing-motion'
import { ThemeToggle } from './theme-toggle'

// Cijene su klikabilne — svaka vodi ravno u wizard s već pretpostavljenim
// tipom rada (?tip=s|z|d preskače pitanje "koji rad pišeš"). Ne vodi izravno
// na Stripe: kupnja zahtijeva prijavu i postojeći projekt (academic_project_id,
// Audit 4), pa je najpošteniji izravan korak "kreni od tog tipa rada", ne
// lažna "kupi odmah" tipka koja bi svejedno morala prvo tražiti prijavu.
const PASSES = [
  { tip: 's', name: 'Seminarski Pass', price: '29,90 €', desc: 'plan, izvori, pisanje i sadržajna revizija', days: 120, includes: ['Plan i literatura', 'Pisanje po sekcijama', 'Sadržajna revizija'] },
  { tip: 'z', name: 'Završni Pass', price: '79,90 €', desc: 'istraživačko pitanje, metodologija i mentorov workflow', days: 240, includes: ['Istraživačko pitanje i metodologija', 'Literatura i pisanje', 'Mentorov workflow i obrana'] },
  { tip: 'd', name: 'Diplomski Pass', price: '129,90 €', desc: 'plan istraživanja, sadržajne revizije i priprema obrane', days: 365, includes: ['Plan istraživanja i literatura', 'Pisanje i sadržajne revizije', 'Priprema obrane'] },
]

const LOOP = [
  { verb: 'Napiši', who: 'Katedra, tvoj mentor', text: 'Od teme i plana do pisanja po sekcijama, uz tvoje odobravanje svakog koraka.' },
  { verb: 'Provjeri', who: 'Lekta', text: 'Lekta provjerava stvarni dokument, ne samo tekst koji si zalijepio.' },
  { verb: 'Predaj', who: 'Ti, sa sigurnošću', text: 'Vidiš što je u redu i što još treba ispraviti, pa predaješ rad bez nagađanja.' },
]

export default function LandingPage() {
  return (
    <div className="katedra-page landing-page landing-root" data-skin="kreda" data-landing-motion="true">
      <LandingMotion />
      <div className="wrap landing-wrap">
        <header className="landing-header" data-reveal="true">
          <div className="landing-brand">
            <div className="logo-badge" aria-hidden="true">K</div>
            <div>
              <p className="landing-brand-title">Katedra</p>
              <p className="landing-brand-subtitle">Od teme do obrane</p>
            </div>
          </div>
          <div className="landing-header-actions"><ThemeToggle /><Link href="/prijava" className="landing-login-link">Prijavi se</Link></div>
        </header>

        <main id="main-content">
        {/* HERO: obećanje + jedan glavni CTA */}
        <section className="landing-hero" data-reveal="true" aria-labelledby="landing-hero-title">
          <h1 id="landing-hero-title" className="landing-hero-title">
            Završi rad bez nagađanja.
          </h1>
          <p className="landing-hero-lead">
            Katedra te vodi od teme do obrane, prati otvorene zadatke i mentorove povratne
            informacije te pomaže provjeriti uvjete uporabe AI-ja. Lekta provjerava stvarni dokument prije predaje.
          </p>
          <div className="landing-actions">
            {/* Obični <a>, ne next/link: /pisi ima BOOT <script> koji čita ?screen=/
                ?tip= prije prvog painta da izbjegne flash krivog ekrana — taj script
                tag se ne izvršava kod React client-side navigacije (Link), samo kod
                pravog učitavanja stranice. */}
            <a href="/pisi" className="copy-btn landing-primary-cta">
              Počni pisati →
            </a>
            <a href="/pisi?screen=scan" className="landing-text-link">
              Ili samo provjeri dokument, bez prijave
            </a>
          </div>
        </section>

        {/* PETLJA: Napiši → Provjeri → Predaj */}
        <section className="landing-loop" data-reveal="true" aria-labelledby="landing-loop-title">
          <h2 id="landing-loop-title" className="landing-section-label">Napiši → Provjeri → Predaj</h2>
          <ol className="landing-loop-list">
            {LOOP.map((s, i) => (
              <li key={s.verb} className="landing-loop-item">
                <span className="landing-loop-num" aria-hidden="true">{i + 1}</span>
                <h3 className="landing-loop-verb">{s.verb}</h3>
                <p className="landing-loop-who">{s.who}</p>
                <p className="landing-loop-text">{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* POVJERENJE: privatnost, potvrđena pravila fakulteta, Lekta */}
        <section className="landing-trust" data-reveal="true" aria-labelledby="landing-trust-title">
          <h2 id="landing-trust-title" className="landing-trust-title">AI se prilagođava pravilima tvog projekta, ne obrnuto.</h2>
          <p className="landing-trust-lead">
            Katedra primjenjuje potvrđena institucionalna pravila kad su dostupna.
            Generiranje teksta za predaju zahtijeva potvrđeno dopuštenje.
            Dostupna je i pomoć u planiranju, razumijevanju i uređivanju tvog teksta.
          </p>
          <ul className="landing-trust-list">
            <li><b>Privatnost.</b> Tvoji radovi su tvoji; što i kako čuvamo opisano je u <Link href="/privatnost">politici privatnosti</Link>.</li>
            <li><b>Potvrđena pravila fakulteta.</b> Pravila se primjenjuju samo kad su potvrđena, a ne pretpostavljena.</li>
            <li><b>Tehničku provjeru radi Lekta.</b> Katedra ti pomaže pisati, a Lekta provjerava stvarni dokument.</li>
          </ul>
        </section>

        <section className="landing-proof" data-reveal="true" aria-labelledby="landing-proof-title">
          <div className="landing-proof-intro">
            <p className="landing-proof-kicker">PROIZVOD U PRAKSI</p>
            <h2 id="landing-proof-title">Kako izgleda jedan projekt</h2>
            <p>Ne dobivaš samo odgovor u chatu. Dobivaš trag rada: što je pronađeno, što je provjereno, što još nedostaje i koji je sljedeći potez.</p>
            <strong>Ilustrativni FPZG projekt</strong>
          </div>
          <ol className="landing-proof-flow" aria-label="Primjer tijeka projekta">
            <li><span>01</span><b>Istraživanje</b><em>18 izvora pronađeno</em></li>
            <li><span>02</span><b>Provjera izvora</b><em>16 izvora potvrđeno</em></li>
            <li><span>03</span><b>Plan rada</b><em>6 poglavlja i istraživačko pitanje</em></li>
            <li><span>04</span><b>Lekta provjera</b><em>formalna provjera stvarnog DOCX-a</em></li>
          </ol>
          <p className="landing-proof-note">Primjer tijeka, ne jamstvo rezultata. Stvarni opseg ovisi o radu, materijalima i pravilima ustanove.</p>
        </section>

        <section className="landing-comparison" data-reveal="true" aria-labelledby="landing-comparison-title">
          <div className="landing-comparison-intro">
            <p className="landing-proof-kicker">ZAŠTO KATEDRA</p>
            <h2 id="landing-comparison-title">Zašto nije samo chat?</h2>
            <p>Obični AI chat može pomoći s pojedinačnim pitanjem. Katedra je projektni prostor koji čuva kontekst, prikazuje što nedostaje i vodi prema provjeri dokumenta.</p>
          </div>
          <div className="landing-comparison-scroll">
            <table>
              <caption className="k-visually-hidden">Usporedba običnog chata i Katedre</caption>
              <thead><tr><th scope="col">Trebaš</th><th scope="col">Obični chat</th><th scope="col">Katedra</th></tr></thead>
              <tbody>
                <tr><th scope="row">Kontekst</th><td>Razgovor se lako raspline.</td><td>Jedan projekt, rukopis i aktivna sekcija.</td></tr>
                <tr><th scope="row">Izvori</th><td>Odgovor može doći bez provjerljivog traga.</td><td>Izvori se provjeravaju zasebno, prije nego uđu u rad.</td></tr>
                <tr><th scope="row">Napredak</th><td>Sam pamtiš gdje si stao.</td><td>Faza, otvoreni zadaci i jedan sljedeći korak.</td></tr>
                <tr><th scope="row">Predaja</th><td>Nema projektnu provjeru DOCX-a.</td><td>Lekta provjerava stvarni dokument prije predaje.</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* KAKO POČETI — čist numerirani niz, bez kartica */}
        <section className="landing-steps" data-reveal="true" aria-labelledby="landing-steps-title">
          <h2 id="landing-steps-title" className="landing-section-label">Kako radi: 3 koraka</h2>
          <div className="landing-step-grid">
            <div>
              <div className="landing-step-badge" aria-hidden="true">1</div>
              <p>
                <b>Odgovori na nekoliko pitanja o radu:</b> koji rad, koja tema, kad je rok. Vodi te
                korak po korak, ništa ne moraš znati unaprijed.
              </p>
            </div>
            <div>
              <div className="landing-step-badge" aria-hidden="true">2</div>
              <p>
                <b>Dodaj datoteke:</b> app ti kaže točno što pomaže: upute fakulteta, literatura,
                postojeći draft. Nemaš nešto? Preskoči, radi i bez toga.
              </p>
            </div>
            <div>
              <div className="landing-step-badge" aria-hidden="true">3</div>
              <p>
                <b>Pišeš ovdje:</b> prvo detaljan plan, zatim pisanje uz tvoje odobravanje svakog
                koraka i uz dostupna potvrđena pravila. Prije predaje, Lekta provjerava
                stvarni dokument.
              </p>
            </div>
          </div>
        </section>

        {/* CIJENE — kartice jer se stvarno uspoređuju 3 opcije */}
        <section className="landing-pricing" data-reveal="true" aria-labelledby="landing-pricing-title">
          <h2 id="landing-pricing-title" className="landing-section-label">Jedna kupnja, jedan rad</h2>
          <div className="landing-price-grid">
            {PASSES.map(p => (
              <a key={p.tip} href={`/pisi?tip=${p.tip}`} className="panel landing-pass-card" data-reveal="true" aria-label={`Odaberi ${p.name} za ${p.price}`}>
                <div className="landing-pass-name">{p.name}</div>
                <div className="landing-pass-price">{p.price}</div>
                <div className="landing-pass-desc">{p.desc}</div>
                <ul className="landing-pass-includes">{p.includes.map(item => <li key={item}>{item}</li>)}</ul>
                <div className="landing-pass-term">Vrijedi {p.days} dana</div>
                <div className="landing-pass-pick" aria-hidden="true">Odaberi →</div>
              </a>
            ))}
          </div>
          <p className="landing-pricing-note">
            Pass otključava Katedru i Lektu za taj konkretan rad. Plan i program te Lekta
            provjera ostaju besplatni bez kupnje. AI korištenje podliježe zaštitnim limitima korištenja;
            detaljan opseg vidiš prije potvrde plaćanja.
          </p>
        </section>

        {/* FINALNI CTA */}
        <section className="landing-final-cta" data-reveal="true" aria-label="Počni pisati">
          <a href="/pisi" className="copy-btn landing-primary-cta landing-final-btn">
            Počni pisati →
          </a>
        </section>

        </main>

        <footer className="landing-footer" data-reveal="true">
          <Link href="/privatnost">Politika privatnosti</Link>
          <Link href="/uvjeti">Uvjeti korištenja</Link>
          <Link href="/prijava">Prijava</Link>
          <a href="mailto:podrska@katedra.hr">podrska@katedra.hr</a>
        </footer>
      </div>
    </div>
  )
}
