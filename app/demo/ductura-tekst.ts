// Tekst panela "Kako to Ductura rješava" na završnom zaslonu demonstracije.
// PISE GA SAMO VLASNIK (PRODUCT_CONSTITUTION.md, "Smjer proizvoda"): Katedra ne iznosi tvrdnje o
// Ducturi koje vlasnik nije potvrdio. Dok je `popunjeno` false, panel prikazuje vidljivu oznaku
// TODO umjesto teksta. Vlasnik upisuje odlomke u `odlomci` i postavlja `popunjeno` na true.
// Bez em i en crtica; ravni navodnici ".

export interface DucturaPanelTekst {
  /** Naslov panela. */
  naslov: string
  /** false dok vlasnik ne upiše i ne potvrdi tekst; tada se prikazuje TODO oznaka. */
  popunjeno: boolean
  /** Odlomci panela, redom. Prazno dok je popunjeno false. */
  odlomci: string[]
}

export const DUCTURA_PANEL: DucturaPanelTekst = {
  naslov: 'Kako to Ductura rješava',
  popunjeno: false,
  // TODO(vlasnik): upiši potvrđeni tekst o Ducturi, pa postavi popunjeno: true.
  odlomci: [],
}

/** Tekst oznake koji se prikazuje dok vlasnik ne popuni panel. */
export const DUCTURA_TODO_OZNAKA = 'TODO: ovaj tekst piše vlasnik. Katedra ovdje ne iznosi tvrdnje o Ducturi.'
