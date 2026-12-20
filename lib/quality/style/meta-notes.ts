// Meta-napomene u prozi. NIJE port skripte iz paketa: paket ne mjeri ovo (markeri su fiksni vokabular, `intake.md` §0.7b:
// [TREBA IZVOR], [PROVJERI STR.], [PROVJERI ČL.], [PROVJERI NN BR.]), nego trazi da napomene idu u tablicu RUČNO PROVJERI,
// a ne usred teksta rada. Uzorak je namjerno uzak (izricita oznaka napomene upucena autoru), da lazni nalaz ne blokira.
// Razina: HARD, jer poruka autoru u tekstu rada zaobilazi greppabilne markere i ne smije stici u predaju.

import { sentences } from './text'
import type { Chapter, StyleFinding } from './types'

const META_NOTE = /^(?:Napomena|Bilješka|Opaska|Uputa)\s+(?:za|uz)\s+(?:studenta|studenticu|autora|autoricu|mentora|mentoricu)\s*:/iu

export const FIXED_MARKERS = ['[TREBA IZVOR]', '[PROVJERI STR.]', '[PROVJERI ČL.]', '[PROVJERI NN BR.]', '[PODATAK: opis]'] as const

export interface MetaNoteHit { chapter: string; sentence: string }

export function findMetaNotes(chapters: Chapter[]): MetaNoteHit[] {
  const out: MetaNoteHit[] = []
  for (const ch of chapters) {
    for (const p of ch.paragraphs) {
      for (const s of sentences(p)) {
        if (META_NOTE.test(s)) out.push({ chapter: ch.title, sentence: s.length <= 100 ? s : `${s.slice(0, 99)}…` })
      }
    }
  }
  return out
}

export function metaNoteFindings(hits: MetaNoteHit[]): StyleFinding[] {
  return hits.map((h) => ({
    id: 'meta-napomena', dimension: 'meta' as const, level: 'HARD' as const, severity: 'greska' as const, chapter: h.chapter,
    message: 'napomena autoru stoji usred proze rada',
    advice: `Izbriši je iz teksta i prebaci u popis RUČNO PROVJERI; u tekstu ostaju samo fiksni markeri (${FIXED_MARKERS.join(', ')}).`,
    excerpt: h.sentence,
  }))
}
