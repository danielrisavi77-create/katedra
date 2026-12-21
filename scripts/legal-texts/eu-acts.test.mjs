import { describe, expect, it } from 'vitest'

import { parseAct } from './eu-acts.mjs'

// Oba oblika službenog XHTML-a: pročišćena verzija (title-article-norm, no-parag, oznake ispravka) i Službeni list (ti-art).
const CONSOLIDATED = `<html><head><title>: 32016R0679 HR</title></head><body>
<div id="art_1"><p class="title-article-norm" id="x">Članak\u00a01.</p><div class="eli-title"><p class="stitle-article-norm">Predmet</p></div>
<div class="norm"><span class="no-parag">1.  </span><div class="norm inline-element"><p class="norm">Ovom se Uredbom:</p><p class="modref"><a href="#c">▼C1</a></p><div><span>(a) </span></div><p class="norm">štite prava <a href="#E0001">(<span class="superscript">1</span>)</a>;</p></div></div>
<div class="norm"><span class="no-parag">2.  </span><div class="norm inline-element">►C2 Drugi stavak <span class="italics">Službenom listu</span>. ◄</div></div></div>
<p class="title-division-1">POGLAVLJE II.</p>
<div id="art_2"><p class="title-article-norm">Članak 2.</p><p class="norm">Jedini stavak članka.</p></div>
<div class="eli-subdivision" id="fnp_1"><p class="norm">Ova je Uredba obvezujuća.</p></div></body></html>`
const ACT = { key: 'OUZP', count: 2 }

describe('snimka članaka akata EU', () => {
  it('stavci i naslov članka, bez oznaka ispravka, bilježaka, naslova poglavlja i završne odredbe', () => {
    expect(parseAct(CONSOLIDATED, ACT)).toEqual({ manifestation: null, articles: [
      { number: 1, heading: 'Predmet', paragraphs: [{ n: 1, text: '1. Ovom se Uredbom: (a) štite prava;' }, { n: 2, text: '2. Drugi stavak Službenom listu.' }] },
      { number: 2, paragraphs: [{ n: null, text: 'Jedini stavak članka.' }] },
    ] })
  })

  it('oblik Službenog lista (Povelja)', () => {
    const html = '<title>C_2016202HR.01038901.xml</title><p class="ti-art">Članak 1.</p><p class="sti-art">Dostojanstvo</p><p class="normal">1.   Prvo pravo svake osobe.</p><p class="normal">2.   Drugo pravo osobe.</p><hr class="doc-end"/>'
    expect(parseAct(html, { key: 'Povelja', count: 1 })).toEqual({ manifestation: 'C_2016202HR.01038901', articles: [{ number: 1, heading: 'Dostojanstvo', paragraphs: [{ n: 1, text: '1. Prvo pravo svake osobe.' }, { n: 2, text: '2. Drugo pravo osobe.' }] }] })
  })

  it('negativna kontrola: preskočen članak, krivi broj članaka i preskočen stavak ruše snimku', () => {
    expect(() => parseAct(CONSOLIDATED.replace('Članak 2.', 'Članak 3.'), ACT)).toThrow(/očekivan članak 2/)
    expect(() => parseAct(CONSOLIDATED, { ...ACT, count: 99 })).toThrow(/2 članaka umjesto 99/)
    expect(() => parseAct(CONSOLIDATED.replace('no-parag">2.', 'no-parag">4.'), ACT)).toThrow(/nisu redom/)
  })
})
