export const KATEDRA_PASS_PRODUCT_IDS = [
  'katedra_pass_seminarski',
  'katedra_pass_zavrsni',
  'katedra_pass_diplomski',
  'katedra_pass_specijalisticki',
  'katedra_pass_doktorski',
]

// Samo naslijeđeni redovi bez product_id (prije zajedničkog kataloga SKU-ova). Specijalistički i doktorski Pass
// nikad nisu imali takve redove, pa se prepoznaju isključivo po product_id iz KATEDRA_PASS_PRODUCT_IDS.
export const KATEDRA_PASS_WORK_TYPES = [
  'seminarski',
  'zavrsni',
  'diplomski',
]

export function katedraPassProductId(productKey) {
  const productId = `katedra_pass_${String(productKey || '').trim()}`
  return KATEDRA_PASS_PRODUCT_IDS.includes(productId) ? productId : null
}

export function katedraPassProductFilter() {
  return `and(product_id.is.null,work_type.in.(${KATEDRA_PASS_WORK_TYPES.join(',')})),product_id.in.(${KATEDRA_PASS_PRODUCT_IDS.join(',')})`
}

export function katedraPassAccountFilter() {
  return katedraPassProductFilter()
}
