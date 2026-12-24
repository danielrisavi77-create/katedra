// Zajedničko crtanje prikaza (grafikoni, dijagrami): bijeg znakova, prijelom teksta i uzorci koji zamjenjuju boju u ispisu.
// SVG se slaže kao tekst, bez preglednika, pa se širina riječi procjenjuje; procjena je namjerno malo šira od stvarne.

export const escapeSvg = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const NARROW = /[iljtfr.,:;'|!()[\] ]/
const WIDE = /[mwČŠŽĐ%@]|[A-Z]/

/** Približna širina teksta u jedinicama slike za serifno pismo zadane veličine. */
export function textWidth(value: string, size: number): number {
  let width = 0
  for (const char of value) width += NARROW.test(char) ? 0.32 : WIDE.test(char) ? 0.76 : 0.52
  return width * size
}

function clipTo(value: string, width: number, size: number): string {
  let out = value
  while (out.length > 1 && textWidth(`${out}…`, size) > width) out = out.slice(0, -1)
  return `${out.trimEnd()}…`
}

/** Tekst prelomljen na retke zadane širine; preko `maxLines` zadnji redak završava znakom "…". */
export function wrapText(value: string, width: number, size: number, maxLines: number): string[] {
  const lines: string[] = []
  let line = ''
  const push = (word: string) => {
    const next = line ? `${line} ${word}` : word
    if (textWidth(next, size) <= width) { line = next; return }
    if (line) lines.push(line)
    line = word
    // Riječ dulja od retka lomi se na znaku, da ne izađe iz okvira.
    while (textWidth(line, size) > width && line.length > 1) {
      let cut = line.length - 1
      while (cut > 1 && textWidth(line.slice(0, cut), size) > width) cut -= 1
      lines.push(line.slice(0, cut))
      line = line.slice(cut)
    }
  }
  value.split(/\s+/).filter(Boolean).forEach(push)
  if (line) lines.push(line)
  if (lines.length <= maxLines) return lines
  return [...lines.slice(0, maxLines - 1), clipTo(`${lines[maxLines - 1]} ${lines[maxLines]}`, width, size)]
}

export const num = (value: number): string => String(Math.round(value * 10) / 10)

/** Retci teksta jedan ispod drugog; `y` je osnovna crta prvog retka. */
export function textLines(lines: readonly string[], x: number, y: number, options: { size: number; fill: string; anchor?: 'start' | 'middle' | 'end'; bold?: boolean; leading?: number }): string {
  const leading = options.leading ?? options.size * 1.25
  return lines.map((line, index) => `<text x="${num(x)}" y="${num(y + index * leading)}" font-size="${options.size}" fill="${options.fill}"${options.anchor && options.anchor !== 'start' ? ` text-anchor="${options.anchor}"` : ''}${options.bold ? ' font-weight="bold"' : ''}>${escapeSvg(line)}</text>`).join('')
}

const segment = (x1: number, y1: number, x2: number, y2: number): string => `M${num(x1)},${num(y1)}L${num(x2)},${num(y2)}`

/**
 * Uzorak preko obojene plohe (niz 0 je pun). Crte su izračunate i odrezane na rub plohe, bez <pattern>, jer ga čitači
 * SVG-a u uredskim programima ne crtaju svi jednako.
 */
export function hatch(series: number, x: number, y: number, width: number, height: number, color = '#ffffff'): string {
  const kind = series % 6
  if (!kind || width < 5 || height < 4) return ''
  const gap = 6
  const parts: string[] = []
  const diagonal = (mirror: boolean) => {
    for (let c = gap; c < width + height; c += gap) {
      const from = Math.max(0, c - height)
      const to = Math.min(width, c)
      if (to - from < 1) continue
      parts.push(mirror ? segment(x + width - from, y + c - from, x + width - to, y + c - to) : segment(x + from, y + c - from, x + to, y + c - to))
    }
  }
  if (kind === 1 || kind === 5) diagonal(false)
  if (kind === 4 || kind === 5) diagonal(true)
  if (kind === 2) for (let at = gap; at < height; at += gap) parts.push(segment(x, y + at, x + width, y + at))
  if (kind === 3) for (let at = gap; at < width; at += gap) parts.push(segment(x + at, y, x + at, y + height))
  return parts.length ? `<path d="${parts.join('')}" stroke="${color}" stroke-width="1.3" fill="none"/>` : ''
}

/** Oznaka točke niza: krug, kvadrat, trokut, romb, obrnuti trokut, križić. */
export function marker(series: number, x: number, y: number, color: string, r = 4): string {
  const point = (dx: number, dy: number) => `${num(x + dx * r)},${num(y + dy * r)}`
  switch (series % 6) {
    case 0: return `<circle cx="${num(x)}" cy="${num(y)}" r="${r}" fill="${color}"/>`
    case 1: return `<rect x="${num(x - r * 0.9)}" y="${num(y - r * 0.9)}" width="${num(r * 1.8)}" height="${num(r * 1.8)}" fill="${color}"/>`
    case 2: return `<polygon points="${point(0, -1.2)} ${point(1.15, 0.9)} ${point(-1.15, 0.9)}" fill="${color}"/>`
    case 3: return `<polygon points="${point(0, -1.35)} ${point(1.35, 0)} ${point(0, 1.35)} ${point(-1.35, 0)}" fill="${color}"/>`
    case 4: return `<polygon points="${point(0, 1.2)} ${point(1.15, -0.9)} ${point(-1.15, -0.9)}" fill="#ffffff" stroke="${color}" stroke-width="1.6"/>`
    default: return `<path d="M${point(-1, -1)}L${point(1, 1)}M${point(-1, 1)}L${point(1, -1)}" stroke="${color}" stroke-width="2" fill="none"/>`
  }
}
