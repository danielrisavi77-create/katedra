/**
 * Vokabular privremenih oznaka u tekstu rada. Isti kao u katedra-pkg (intake.md §0.7b), jer ih
 * verifikator (check_placeholders.py) traži doslovno. Ne mijenjaj oblik.
 * Ovo nije doktrina pisanja: preglednik ga treba da istakne oznake u tekstu.
 */
export const MARKERS = {
  needsSource: '[TREBA IZVOR]',
  checkPage: '[PROVJERI STR.]',
  checkArticle: '[PROVJERI ČL.]',
  checkGazette: '[PROVJERI NN BR.]',
} as const
