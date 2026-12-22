import { PACK_UNIT_COUNT } from '../lib/academic/pack-facts'

// Mobilni početni zaslon (ispod 820 px): isti sadržaj obećanja, jedan stupac, jedan glavni korak.
// Prikazuje se samo u CSS-u (.landing-m), na stolnom sučelju je skriven. Ne sadrži <main> ni stilove u markupu.
const CONTENTS = [
  { name: 'Plan', note: 'besplatno' },
  { name: 'Pisanje', note: 'gledaš uživo' },
  { name: 'Predaja', note: 'Word po pravilima' },
]

function Arrow() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 12h15M13 6l6 6-6 6" />
    </svg>
  )
}

export default function MobileLanding() {
  return (
    <div className="landing-m" data-landing-mobile="true">
      <div className="landing-m-hero">
        <div className="landing-m-top">
          <span className="landing-m-brand">Katedra</span>
          <a href="/prijava" className="landing-m-login">Prijava</a>
        </div>
        <h1 className="landing-m-title">Tvoj rad, od teme do predaje.</h1>
        <p className="landing-m-lead">Upišeš fakultet i temu. Katedra složi plan, napiše rad poglavlje po poglavlje i uz svaku tvrdnju provjeri izvor.</p>
        <div className="landing-m-actions">
          {/* Obični <a>: /pisi čita ?screen= i ?start= prije prvog iscrtavanja. */}
          <a href="/pisi" className="landing-m-btn">Započni rad <Arrow /></a>
          <a href="/pisi?start=existing" className="landing-m-link">Već imam dio rada</a>
        </div>
      </div>
      <div className="landing-m-sheet">
        <ol className="landing-m-list" aria-label="Kako teče rad">
          {CONTENTS.map((item) => <li key={item.name}><b>{item.name}</b><span>{item.note}</span></li>)}
        </ol>
        <p className="landing-m-foot">Za {PACK_UNIT_COUNT} fakulteta i veleučilišta u Hrvatskoj. Formu dokumenta provjerava Lekta.</p>
        <p className="landing-m-legal"><a href="/privatnost">Privatnost</a><a href="/uvjeti">Uvjeti</a></p>
      </div>
    </div>
  )
}
