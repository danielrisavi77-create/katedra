import { describe, expect, it } from 'vitest'

import { parseTreaty } from './eu-treaties.mjs'

// Isječak u obliku službenog XHTML-a Ureda za publikacije (CONVEX): div članka "024", stavci "024.001", poziv na
// bilješku kao <a href="#ntr...">, točke u tablici (tbl-num i tbl-txt).
const XHTML = `<?xml version="1.0" encoding="UTF-8"?><html><head><title>C_2016202HR.01000101.xml</title></head><body>
<p class="doc-ti">UGOVOR O EUROPSKOJ UNIJI (PROČIŠĆENA VERZIJA)</p>
<div id="024">
  <p id="x" class="ti-art">Članak 24.</p>
  <p class="sti-art"><span class="sp-normal">(bivši članak 11. UEU-a)</span></p>
  <div id="024.001"><p class="normal">1.   Nadležnost Unije <a id="n1" href="#ntr1-X">(<span class="super note-tag">1</span>)</a> obuhvaća &#8222;sva&#8220; područja.</p></div>
  <div id="024.002"><p class="normal">2.   Unija djeluje radi:</p>
    <table><tr><td><p class="tbl-num">(a)</p></td><td><p class="tbl-txt">zaštite vrijednosti;</p></td></tr></table>
  </div>
</div>
<div id="025"><p class="ti-art">Članak 25.</p><p class="normal">Unija vodi politiku.</p></div>
<p class="doc-ti">PROTOKOLI</p>
</body></html>`

const ACT = { key: 'UEU', heading: 'UGOVOR O EUROPSKOJ UNIJI (PROČIŠĆENA VERZIJA)', articles: [24, 25] }

describe('snimka članaka iz službenog XHTML-a', () => {
  it('stavci, bivši članak, točke tablice u istom retku, bez poziva na bilješke', () => {
    const { manifestation, articles } = parseTreaty(XHTML, ACT)
    expect(manifestation).toBe('C_2016202HR.01000101')
    expect(articles[0]).toEqual({
      number: 24,
      former: '(bivši članak 11. UEU-a)',
      paragraphs: [
        { n: 1, text: '1. Nadležnost Unije obuhvaća „sva“ područja.' },
        { n: 2, text: '2. Unija djeluje radi: (a) zaštite vrijednosti;' },
      ],
    })
    expect(articles[1]).toEqual({ number: 25, paragraphs: [{ n: null, text: 'Unija vodi politiku.' }] })
  })

  it('negativna kontrola: članak kojeg nema ili krivi naslov u divu ruši snimku', () => {
    expect(() => parseTreaty(XHTML, { ...ACT, articles: [26] })).toThrow(/nema članka 26/)
    expect(() => parseTreaty(XHTML.replace('Članak 25.', 'Članak 52.'), ACT)).toThrow(/nije članak 25/)
    expect(() => parseTreaty(XHTML, { ...ACT, heading: 'UGOVOR O FUNKCIONIRANJU' })).toThrow(/nema naslova/)
  })
})
