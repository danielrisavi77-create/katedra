import { afterAll } from 'vitest'

// TipTap uređivač uništava tek tajmerom od 1 ms nakon odmontiranja. Ako se jsdom ugasi prije toga, tajmer padne
// na „window is not defined“ i sruši cijeli CI iako su svi testovi prošli. Zato kraj datoteke pričeka taj tajmer.
// Pravi setTimeout pamti se odmah, da čekanje radi i kad datoteka ostavi lažne tajmere.
const realSetTimeout = globalThis.setTimeout

export async function waitForEditorTeardown(): Promise<void> {
  if (typeof window === 'undefined') return
  await new Promise<void>((resolve) => { realSetTimeout(resolve, 10) })
}

afterAll(waitForEditorTeardown)
