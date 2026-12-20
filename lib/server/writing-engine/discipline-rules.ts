// Posebna pravila pisanja po struci (doktrina). Server-only: preseljeno iz lib/academic/disciplines.ts
// da ne završe u pregledničkom paketu; uvozi ih lib/academic/writing-brief.ts.
import type { DisciplineId } from '../../academic/disciplines'

export const DISCIPLINE_RULES: Record<DisciplineId, readonly string[]> = {
  drustvene: [
    'Teza koja se dade osporiti provlači se kroz sva poglavlja i zatvara u zaključku.',
    'Za završni i diplomski rad najmanje dvije različite perspektive na temu; teorija se vezuje uz analizu.',
  ],
  ekonomija: [
    'Vlastita tablica ili izračun je obvezna kad su podaci priloženi, s izvorom "Izvor: autorov izračun prema ..."; bez priloženih podataka piše se postupak izračuna i označeno mjesto za rezultat, bez izmišljenih brojki.',
    'Brojka iz prikaza ne prepisuje se u prozu bez veze na prikaz; razdoblje i osnova moraju biti usporedivi.',
  ],
  pravo: [
    'Propis se navodi s NN brojem i godinom, člankom i stavkom; ono što nije potvrđeno nosi [PROVJERI ČL.] ili [PROVJERI NN BR.].',
    'Izvori se citiraju u fusnotama; sudska odluka s točnom oznakom (sud, broj, datum).',
  ],
  medicina: [
    'IMRaD: rezultati se samo iznose, tumačenje ide u raspravu.',
    'Etičko povjerenstvo i privola ispitanika navode se u metodama; statistika s testom, razinom značajnosti i veličinom uzorka.',
  ],
  tehnika: [
    'Slike i sheme imaju natpis i izvor; svaka je spomenuta u tekstu.',
    'Evaluacija se temelji na mjerenjima: postav, metrika, rezultat i usporedba s postojećim rješenjem.',
  ],
  humanistika: [
    'Izvorna građa i primarni tekst citiraju se doslovno uz točan lokator; sekundarna literatura ih ne zamjenjuje.',
    'Fusnote: prvo puni oblik, zatim skraćeni; "ibid." samo uz neposredno prethodnu bilješku.',
  ],
  prirodne: [
    'IMRaD: metode toliko precizne da se pokus može ponoviti; rezultati bez tumačenja.',
    'Mjerne jedinice, mjerna nesigurnost i broj ponavljanja uz svaku izmjerenu veličinu.',
  ],
  umjetnost: [
    'Nastanak rada dokumentira se po koracima (skice, odluke, materijali) i ilustrira slikama s izvorom.',
    'Slike su označene autorom, godinom i izvorom; opis rada ne zamjenjuje argument.',
  ],
}
