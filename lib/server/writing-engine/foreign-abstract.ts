// Sažetak na stranom jeziku studija (UNIZD: francuski, njemački ...): zasebna uloga u specifikaciji i zaseban korak
// pisanja. Prije je dobivao ulogu "sazetak" kao i hrvatski sažetak, pa su oba traženja dobivala istu uputu (hrvatski
// sažetak iz poglavlja), a odgovori su se poništavali jer su dijelili isti korak. Prepoznaje se po naslovu (naslov dolazi
// iz profila ili iz plana koji je napisao model, pa se prepoznaje i "Sažetak na francuskom (Résumé)").
import { foreignAbstractLanguage } from '../../academic/section-roles'

export { foreignAbstractLanguage }

export const isForeignAbstractTitle = (title: string): boolean => foreignAbstractLanguage(title) !== null
