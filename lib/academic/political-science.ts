import type { ManuscriptV1 } from '../manuscript/types'

export function isFpzgPolitics(meta: ManuscriptV1['meta'], overlayUnit?: string, label?: string) {
  return meta?.profileId === 'fpzg-politologija-diplomski'
    || ((overlayUnit || meta?.unitId) === 'fpzg' && /politolog/i.test([label, meta?.program].join(' ')))
}

export function politicalSciencePlan(title: string, hasData: boolean): string {
  const scope = 'Zadrži predmet i populaciju iz naslova. U uvodu obrazloži problem, cilj, izbor građe i redoslijed analize. Svaki prijelaz među slučajevima veži uz konkretan nalaz iz prethodnog slučaja i objasni što idući može potvrditi ili osporiti. Razlikuj događaj od objave, nastanak PDF-a od izdanja i tiskanu stranicu od broja lista u PDF-u.'
  if (/film|kinematograf|propagand/iu.test(title)) {
    return scope + ' Odredi razdoblja i kriterij izbora djela za svaku stranu. Navedi je li dostupan film, scenarij ili tuđi opis te suzi zaključak na dostupnu građu. Iz scenarija ne izvodi reakcije publike.'
  }
  if (/volontir|student|anket|intervju|participativ|političk\S* znanj/iu.test(title)) {
    const evidence = hasData
      ? 'Poveži pitanje s instrumentom i objasni izbor sudionika i obradu odgovora.'
      : 'U methodWarnings označi za koje pitanje nedostaju podaci. Provjeri mijenja li se zaključak izostavljanjem neusporedivih čestica upitnika. Odvoji nacrt terenskog istraživanja od sekundarne analize. Nemoj zamijeniti iskustvo ispitanika odredbama propisa.'
    return scope + ' ' + evidence + ' Dob nije iskustvo. Provjeri populaciju i nazivnik svake stope.'
  }
  return scope + ' Razgraniči inačice pojma prije usporedbe. Za svaki slučaj navedi razdoblje, primarni tekst i protuprimjer. Obrazloži što usporedba ostavlja izvan dosega.'
}
