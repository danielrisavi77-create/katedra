// Uputa za prijedlog dijagrama: model samo raspoređuje ono što u tekstu sekcije već piše. Odgovor je strogi JSON koji
// klijent provjerava redak po redak prema istom tekstu (lib/manuscript/diagram-suggestion.ts).
import type { DiagramKind } from '../../manuscript/diagrams'
import { DATA_RULE, fenceData } from './fence'

export const DIAGRAM_TASK_LINE = 'Zadatak: iz danog teksta rada složi podatke za JEDAN dijagram.'

export const DIAGRAM_SHAPE: Record<DiagramKind, string> = {
  tijek: 'od 3 do 7 redaka [korak, kratko pojašnjenje ili ""], redom kojim se koraci odvijaju',
  hijerarhija: 'redci ["1", naziv], ["2", naziv]: broj je razina, podređeni idu odmah ispod nadređenoga; najviše 12',
  uzrok: 'redci [uzrok, posljedica], samo veze koje tekst izričito tvrdi; isti pojam uvijek istim riječima; najviše 10',
  crta: 'redci [vrijeme, događaj], od najstarijeg prema najnovijem, samo vremena koja u tekstu pišu; najviše 10',
  matrica: 'točno četiri retka [naziv polja, "stavka; stavka"]: gore lijevo, gore desno, dolje lijevo, dolje desno',
}

export function buildDiagramPrompt(input: { kind?: DiagramKind; sectionTitle: string; text: string; english?: boolean }): string {
  const kinds = input.kind ? [input.kind] : Object.keys(DIAGRAM_SHAPE) as DiagramKind[]
  return [
    `Pripremaš podatke za dijagram u akademskom radu na ${input.english ? 'engleskom' : 'hrvatskom'} jeziku. Ne pišeš tekst rada.`,
    DATA_RULE,
    DIAGRAM_TASK_LINE,
    'Koristi samo pojmove, brojke, godine i veze koje u tekstu pišu. Ništa ne dodaj iz vlastitog znanja i ne zaključuj o uzročnosti koju tekst ne tvrdi.',
    'Nazive uzmi iz teksta, skraćene na najviše 8 riječi. Natpis je kratak i opisuje što dijagram prikazuje, bez broja i bez riječi "Dijagram".',
    ...(input.kind ? [] : ['Odaberi vrstu koja najbolje odgovara sadržaju.']),
    'Oblik redaka po vrsti:',
    ...kinds.map((kind) => `- "${kind}": ${DIAGRAM_SHAPE[kind]}`),
    'Kad tekst nema građe za takav dijagram, vrati "rows": [].',
    `Odgovori ISKLJUČIVO JSON-om oblika {"kind":"${kinds.join('|')}","caption":"...","rows":[["...","..."]]}, bez drugog teksta.`,
    '',
    fenceData(`tekst sekcije "${input.sectionTitle}"`, input.text),
  ].join('\n')
}
