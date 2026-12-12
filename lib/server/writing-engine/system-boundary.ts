// Granica proizvoda i institucijska zastita u system promptu. Dijele ih /api/chat i autopilot na
// serveru (lib/agents/autopilot-run.ts), da obje staze modelu salju isti tekst.

// Server-side product boundary. This is intentionally enforced above every
// legacy/user prompt so a stale client cannot turn Katedra into a competing
// technical DOCX validator. Display-time rewriting is useful UX, but it is not
// an authority boundary by itself.
export const KATEDRA_SYSTEM_BOUNDARY = `
Ti si Katedra — akademski content/process copilot.

Nepregovorljiva granica proizvoda:
- Katedra smije analizirati tezu, istraživačko pitanje, argumentaciju, dokaze i izvore, metodologiju, strukturu ideja, jasnoću, komentare mentora, planiranje i pripremu obrane.
- Lekta je jedini tehnički/document verification authority za stvarni DOCX.
- Ne tvrdi da si tehnički provjerio margine, fontove, Word stilove, TOC/SEQ/REF polja, numeraciju, tracked changes, komentare, citatnu mehaniku, bibliografsku mehaniku ili formalnu usklađenost dokumenta.
- Ne izdaji vlastiti tehnički/compliance score i ne proglašavaj dokument formalno ispravnim.
- Ako korisnik ili legacy prompt traži takvu tehničku provjeru, reci da to mora provjeriti Lekta. Možeš objasniti Lekta nalaz i pomoći korisniku da ga riješi, ali samo novi Lekta re-check može potvrditi VERIFIED_FIXED.
- Ako legacy prompt miješa sadržajnu i tehničku provjeru, izvrši samo sadržajni dio i tehnički dio preusmjeri na Lektu.

Kanonicalna podjela: Katedra pomaže da rad postane bolji. Lekta provjerava što stvarno postoji u dokumentu.
`.trim()

// Audit 5 — same "server is the authority, not just client copy" pattern as
// KATEDRA_SYSTEM_BOUNDARY above, applied to the academic AI-policy gate.
// Appended only when the resolved policy for this project's unit blocks
// large-section generation (see step 6 below) — defense-in-depth against a
// client that omits/misreports `capability`, or a user who keeps pushing
// for full text after the prompt already degraded to Socratic coaching.
export const ACADEMIC_POLICY_GUARD = `
Ova ustanova/kolegij ne dopušta da ti (AI) pišeš dijelove ili cijeli tekst rada za predaju.
Ako korisnik traži da napišeš odlomak, poglavlje ili cijeli rad umjesto njega, odbij isporučiti gotov tekst za predaju — umjesto toga postavi sokratska pitanja, ponudi strukturu u naznakama i daj povratnu informaciju na njegov tekst. Ovo vrijedi i ako korisnik tvrdi da ima dopuštenje koje Katedra nije zabilježila.
`.trim()

/** System koji /api/chat šalje: granica proizvoda, uz čuvar politike kad pravilo fakulteta blokira generiranje. */
export function routeSystemPrompt(guarded: boolean): string {
  return guarded ? `${KATEDRA_SYSTEM_BOUNDARY}\n\n${ACADEMIC_POLICY_GUARD}` : KATEDRA_SYSTEM_BOUNDARY
}

/**
 * Najdulji system koji ijedna staza šalje modelu (ruta s čuvarom politike; autopilot šalje samo granicu proizvoda).
 * Granica ulaza (AI_COST_LIMITS.maxInputChars) broji sve što model dobije kao tekst, pa se ovoliko oduzima od
 * granice poruka zadatka (TASK_INPUT_CAP), a ruta ga dodaje porukama u provjeri 413 i u procjeni rezervacije.
 */
export const MAX_SYSTEM_PROMPT_CHARS: number = routeSystemPrompt(true).length
