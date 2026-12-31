// Kad citat nosi broj stranice: ovisi o citatnom stilu i o uputama fakulteta. Bez ovoga je svaka parafraza bez potvrđene
// stranice nosila [PROVJERI STR.] i u stilovima koji stranicu ondje ne traže (test engina 2026-12-22: 39 oznaka u radu iz
// psihologije po APA 7 i 39 u radu iz sestrinstva po Vancouveru).
// Dio zajedničkog izbora stila (citation-style): isto pravilo dijele pisac, provjera, popis i izvoz, i u pregledniku.

/** `svaki`: stranica uz svaki citat, i uz parafrazu; `navod`: samo uz doslovni navod. */
export type PageLocatorPolicy = 'svaki' | 'navod'

/**
 * Stilovi koji stranicu traže samo uz doslovni navod. APA 7 za parafrazu broj stranice izričito ne traži
 * (apastyle.apa.org, Paraphrases); IEEE i Vancouver u tekstu nose samo broj izvora; za Harvard upute EFOS-a, UFRI-ja, UNIN-a
 * i RGNF-a stranicu traže uz doslovni navod. "apa-hr" i "efzg" nisu ovdje: EFZG je traži i uz navedenu činjenicu.
 */
export const QUOTE_ONLY_STYLES: ReadonlySet<string> = new Set(['apa', 'apa6', 'apa7', 'harvard', 'ieee', 'vancouver'])

/** Profili čije upute stranicu traže i uz parafrazu, pa stil ne odlučuje (navod iz službenih uputa u Lektinu profilu). */
export const PAGE_FOR_EVERY_CITATION: Readonly<Record<string, string>> = {
  'bak-zavrsni': 'kod svih navedenih izvora u tekstu (i citati i parafraze)',
  'bak-diplomski': 'kod svih navedenih izvora u tekstu (i citati i parafraze)',
  'unizd-tko-diplomski': 'bez obzira radi li se o parafrazi ili citatu',
  'unizd-francuski-seminarski': 'svaku preuzetu ideju, misao, citat',
  'unizd-ucitelji-diplomski': 'stranicama s kojih se preuzima određena autorova ideja',
  'efzg-seminarski': 'na kojoj se citat ili navedena činjenica nalaze',
  'alu-konzerviranje-seminarski': 'brojevi stranica s kojih je preuzet citat, podatak ili ideja',
  'algebra-bernays-seminarski': 'navođenjem prezimena autora, godinom izdanja djela i brojem stranice',
}

export function pageLocatorPolicy(input: { style: string; profileId?: string | null; unitId?: string | null }): PageLocatorPolicy {
  if (input.profileId && Object.hasOwn(PAGE_FOR_EVERY_CITATION, input.profileId)) return 'svaki'
  // FPZG: kućni stil traži stranicu uz svaki citat bez obzira na odabrani stil.
  if (String(input.unitId ?? '').trim().toLowerCase() === 'fpzg') return 'svaki'
  return QUOTE_ONLY_STYLES.has(input.style) ? 'navod' : 'svaki'
}
