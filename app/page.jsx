import Link from 'next/link'
import './katedra-scoped.css'
import './landing.css'
import LandingMotion from './landing-motion'
import { ThemeToggle } from './theme-toggle'
import BrandMark from './brand-mark'
import MobileLanding from './landing-mobile'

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
  { verb: 'Napiši', who: 'Katedra, tvoj mentor', text: 'Odgovoriš na nekoliko pitanja o radu, dodaš što imaš (upute fakulteta, literaturu, draft) i kreneš: prvo plan, pa pisanje po sekcijama uz tvoje odobravanje svakog koraka.' },
  { verb: 'Provjeri', who: 'Lekta', text: 'Lekta provjerava stvarni dokument, ne samo tekst koji si zalijepio.' },
  { verb: 'Predaj', who: 'Ti, sa sigurnošću', text: 'Vidiš što je u redu i što još treba ispraviti, pa predaješ rad bez nagađanja.' },
]

const FAQ = [
  {
    q: 'Je li korištenje Katedre varanje?',
    a: 'Katedra vodi proces i može napisati prijedlog rada, poglavlje po poglavlje. U rukopis ulazi samo ono što prihvatiš. Neke tvrdnje i izvori mogu ostati nepotvrđeni, pa ih provjeri prije predaje. Pravila o AI-ju ovise o fakultetu i kolegiju: gdje postoji objavljeno pravilo, Katedra ti pokazuje što piše i odakle je preuzeto. Ako pravila nema ili nije potvrđena, provjeri je kod mentora ili na stranicama fakulteta; odgovornost za predani rad ostaje na tebi.',
  },
  {
    q: 'Što vidi moj mentor ili profesor?',
    a: 'Samo ono što mu ti sam pokažeš ili pošalješ. Katedra ne šalje tvoj rad mentoru, profesoru ni fakultetu. Povratnu informaciju mentora možeš unijeti u projekt da je Katedra prati kao otvorene zadatke, a što ćeš i kada predati, odlučuješ ti.',
  },
  {
    q: 'Gdje se čuva moj rad?',
    a: 'Rukopis se sprema u tvom pregledniku. Ako se prijaviš, možeš uključiti spremanje na račun: tada se zadnja verzija rada čuva na tvom računu i otvaraš je na bilo kojem uređaju; isključiti ga i obrisati kopije možeš u svakom trenutku. Detalji su u Politici privatnosti.',
    link: { href: '/privatnost', label: 'Politika privatnosti' },
  },
  {
    q: 'Što ako moj fakultet nije na popisu?',
    a: 'Katedra radi i bez toga. Pravila fakulteta primjenjuju se samo kad su potvrđena, a ne pretpostavljena, pa za fakultet bez potvrđenih pravila dobivaš pomoć u planiranju, istraživanju i pisanju bez tvrdnji o tome što je kod vas dopušteno. Upute svog fakulteta možeš dodati u projekt.',
  },
  {
    q: 'Kako funkcionira Pass i povrat novca?',
    a: 'Pass je jednokratna kupnja za jedan rad i ne obnavlja se automatski. Vrijedi 120 dana (seminarski), 240 (završni) ili 365 (diplomski) od kupnje. Plan i program te Lekta provjera ostaju besplatni bez kupnje. Povrat odobravamo kod tehničkog problema, a pravo na odustajanje i njegove iznimke opisani su u Uvjetima korištenja (§5 i §6).',
    link: { href: '/uvjeti', label: 'Uvjeti korištenja' },
  },
]

export default function LandingPage() {
  return (
    <div className="katedra-page landing-page landing-root" data-landing-motion="true">
      <LandingMotion />
      <div className="wrap landing-wrap">
        <header className="landing-header landing-desktop" data-reveal="true">
          <div className="landing-brand">
            <BrandMark size="lg" />
            <div>
              <p className="landing-brand-title">Katedra</p>
              <p className="landing-brand-subtitle">Od teme do obrane</p>
            </div>
          </div>
          <div className="landing-header-actions"><ThemeToggle /><Link href="/prijava" className="landing-login-link">Prijavi se</Link></div>
        </header>

        <main id="main-content">
        <MobileLanding />
        <div className="landing-desktop">
        {/* HERO: obećanje + jedan glavni CTA */}
        <section className="landing-hero" data-reveal="true" aria-labelledby="landing-hero-title">
          <h1 id="landing-hero-title" className="landing-hero-title">
            Završi rad bez nagađanja.
          </h1>
          <p className="landing-hero-lead">
            Katedra te vodi od teme do obrane, prati otvorene zadatke i mentorove povratne
            informacije te ti pokazuje što fakultet kaže o korištenju AI-ja.
          </p>
          <div className="landing-actions">
            {/* Obični <a>, ne next/link: /pisi ima BOOT <script> koji čita ?screen=/
                ?tip= prije prvog painta da izbjegne flash krivog ekrana — taj script
                tag se ne izvršava kod React client-side navigacije (Link), samo kod
                pravog učitavanja stranice. */}
            <a href="/pisi" className="copy-btn landing-primary-cta">
              Počni pisati
            </a>
            <a href="/pisi?screen=scan" className="landing-text-link">
              Već imam dio rada: pokaži sljedeće korake, bez prijave
            </a>
          </div>
        </section>

        {/* KAKO RADI: jedna petlja Napiši → Provjeri → Predaj */}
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
            <li><b>Podjela posla.</b> Katedra ti pomaže s planom, izvorima i pisanjem; formalnu provjeru dokumenta radi zasebna aplikacija Lekta.</li>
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
          <div className="landing-mock" role="img" aria-label="Ilustracija radnog prostora Katedre s primjerom projekta: plan rada, aktivna sekcija i sljedeći korak">
            <div className="landing-mock-bar" aria-hidden="true">
              <BrandMark size="sm" />
              <span className="landing-mock-title"><b>Katedra</b><small>Europska socijalna politika · seminarski</small></span>
              <span className="landing-mock-chip">Primjer</span>
            </div>
            <div className="landing-mock-body" aria-hidden="true">
              <nav className="landing-mock-nav">
                <span className="is-done">Plan rada</span>
                <span className="is-done">Izvori</span>
                <span className="is-active">Pisanje</span>
                <span>Lekta provjera</span>
              </nav>
              <div className="landing-mock-paper">
                <small>Poglavlje 2 od 6</small>
                <h4>Socijalna dimenzija EU-a</h4>
                <p>Europski stup socijalnih prava donio je dvadeset načela, no njihova provedba i dalje ovisi o <mark>odlukama država članica</mark>.</p>
                <i className="landing-mock-line" />
                <i className="landing-mock-line is-short" />
              </div>
              <aside className="landing-mock-side">
                <b>Sljedeći korak</b>
                <p>Dovrši poglavlje 2 i dodaj izvor uz tvrdnju o provedbi.</p>
                <span className="landing-mock-task">3 otvorena zadatka</span>
                <span className="landing-mock-task">Mentorova bilješka čeka odgovor</span>
              </aside>
            </div>
          </div>
          <p className="landing-proof-note">Primjer tijeka, ne jamstvo rezultata. Stvarni opseg ovisi o radu, materijalima i pravilima ustanove. Ilustracija radnog prostora nije snimka stvarnog projekta.</p>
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
                <tr><th scope="row">Predaja</th><td>Nema projektnu provjeru DOCX-a.</td><td>Formalnu provjeru dokumenta radi Lekta, prije predaje.</td></tr>
              </tbody>
            </table>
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
                <div className="landing-pass-pick" aria-hidden="true">Odaberi</div>
              </a>
            ))}
          </div>
          <p className="landing-pricing-note">
            Pass otključava Katedru i Lektu za taj konkretan rad. Plan i program te Lekta
            provjera ostaju besplatni bez kupnje. AI korištenje podliježe zaštitnim limitima korištenja;
            detaljan opseg vidiš prije potvrde plaćanja.
          </p>
        </section>

        {/* FAQ */}
        <section className="landing-faq" data-reveal="true" aria-labelledby="landing-faq-title">
          <h2 id="landing-faq-title" className="landing-section-label">Česta pitanja</h2>
          <div className="landing-faq-list">
            {FAQ.map(item => (
              <details key={item.q} className="landing-faq-item">
                <summary>{item.q}</summary>
                <p>
                  {item.a}
                  {item.link && <>{' '}<Link href={item.link.href}>{item.link.label}</Link>.</>}
                </p>
              </details>
            ))}
          </div>
        </section>

        {/* FINALNI CTA */}
        <section className="landing-final-cta" data-reveal="true" aria-label="Počni pisati">
          <a href="/pisi" className="copy-btn landing-primary-cta landing-final-btn">
            Počni pisati
          </a>
        </section>

        </div>
        </main>

        <footer className="landing-footer landing-desktop" data-reveal="true">
          <Link href="/privatnost">Politika privatnosti</Link>
          <Link href="/uvjeti">Uvjeti korištenja</Link>
          <Link href="/prijava">Prijava</Link>
          <a href="mailto:podrska@katedra.hr">podrska@katedra.hr</a>
        </footer>
      </div>
    </div>
  )
}
