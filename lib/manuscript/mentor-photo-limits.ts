/** Granice i oznake zadatka mentor_photo. Bez uvoza: čita ih i serverski stroj uputa, koji ne smije povući jszip iz mentor-feedback. */
export const MENTOR_PHOTO_LIMITS = {
  /** Dulja stranica slike poslane modelu. */
  maxEdge: 2_048,
  /** Znakova base64 (oko 1,5 MB slike); jedna slika po zahtjevu. */
  base64Chars: 2_000_000,
  /** Slika odabranih odjednom i najveća ulazna datoteka prije smanjivanja. */
  photos: 10,
  fileBytes: 40 * 1024 * 1024,
  remarks: 30,
  suggestionChars: 500,
  anchorChars: 300,
} as const

export const UNREADABLE = '[nečitko]'
export const WORDLESS = '[oznaka bez riječi]'
