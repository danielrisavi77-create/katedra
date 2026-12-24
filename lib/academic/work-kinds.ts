// Vrste rada koje službene upute izričito dopuštaju, po Lektinu profilu. Kad student nema podataka, specifikacija po
// ovome zna smije li zadano biti pregledni rad ili fakultet traži vlastito istraživanje. Samo ono što u uputama doslovno
// piše; jedinica kojih ovdje nema nije "zabranjena", nego nepotvrđena, i to se studentu tako i kaže.
export interface WorkKindRule {
  /** Pregledni ili teorijski rad: dopušten izričito, ili fakultet traži vlastito empirijsko istraživanje. */
  review: 'dopusten' | 'trazi_istrazivanje'
  /** Ostale vrste koje upute dopuštaju, a traže stvarnu građu koju ima samo student (npr. prikaz slučaja). */
  other?: string
  /** Upute izričito navode prikaz slučaja kao vrstu rada. */
  caseStudy?: true
  /** Dokument i kratak navod iz njega. */
  source: string
}

const VUKA_THEORY = 'upute Veleučilišta u Karlovcu: "ukoliko je riječ o teorijskom radu"'

export const WORK_KIND_RULES: Readonly<Record<string, WorkKindRule>> = {
  'vub-zavrsni-sestrinstvo': {
    review: 'dopusten',
    caseStudy: true,
    other: 'prikaz slučaja (anamnestički podaci, klinička slika i tijek liječenja, proces zdravstvene njege) i stručni rad o metodi ili postupku; prikaz slučaja traži stvarnog bolesnika, njegov pisani pristanak i odobrenje etičkog povjerenstva. U preglednom radu intervencije se smiju izložiti redom procesa zdravstvene njege (sestrinske dijagnoze, ciljevi, intervencije, evaluacija) prema izvorima, bez izmišljenog bolesnika',
    source: 'Upute za izradu završnog rada, Sestrinstvo, VUB, srpanj 2025., 2. Vrste završnih radova (istraživački rad, prikaz slučaja, stručni rad, pregledni rad)',
  },
  'ffzg-psihologija-diplomski': { review: 'trazi_istrazivanje', source: 'Upute Odsjeka za psihologiju FFZG-a, 2024.: student "provede empirijsko istraživanje"' },
  'medri-farmacija-diplomski': { review: 'dopusten', source: 'Naputak za diplomski rad, Farmacija, MEDRI, 2025.: "eksperimentalni ili pregledni rad"' },
  'sumfak-zavrsni': { review: 'dopusten', source: 'Upute ŠUMFAK-a, 2024.: "eksperimentalnog karaktera ili pregledni rad"' },
  'sumfak-diplomski': { review: 'dopusten', source: 'Upute ŠUMFAK-a, 2024.: "izvorni znanstveni ili pregledni znanstveni rad"' },
  'ffst-zavrsni': { review: 'dopusten', source: 'Upute FFST-a: "pregledni ili istraživački rad"' },
  'vuka-lovstvo-zavrsni': { review: 'dopusten', source: VUKA_THEORY },
  'vuka-prehrambena-zavrsni': { review: 'dopusten', source: VUKA_THEORY },
  'vevu-zavrsni': { review: 'dopusten', source: 'Upute VEVU-a, prilog 4: "istraživački ili pregledni"' },
  'vevu-diplomski': { review: 'dopusten', source: 'Upute VEVU-a, prilog 4: "istraživački ili pregledni"' },
  'unizd-zdravstvo-zavrsni': { review: 'dopusten', source: 'profil fakulteta: "Razrada teme (pregledni rad)"' },
  'unizd-zdravstvo-diplomski': { review: 'dopusten', source: 'profil fakulteta: "Razrada teme (pregledni rad)"' },
  'erf-diplomski': { review: 'dopusten', source: 'profil fakulteta: "istraživački ili pregledni"' },
  'sfzg-diplomski': { review: 'dopusten', caseStudy: true, source: 'profil fakulteta: "znanstveni, stručni, pregledni ili prikaz slučaja"' },
}

export const workKindRule = (profileId: string | null | undefined): WorkKindRule | null =>
  profileId && Object.hasOwn(WORK_KIND_RULES, profileId) ? WORK_KIND_RULES[profileId] : null
