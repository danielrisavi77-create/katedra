'use client'

import { useId, useState } from 'react'

import { AUTHOR_STYLE_MIN_WORDS, measureAuthorStyle, normalizeAuthorStyle, type AuthorStyle } from '../../../lib/quality/style/author-style'
import './author-style-field.css'

/** Studentov raniji tekst mjeri se u pregledniku; u projekt idu samo mjere, a zalijepljeni tekst se odmah briše. */
export function AuthorStyleField({ value, onChange }: { value?: AuthorStyle; onChange: (value: AuthorStyle | undefined) => void }) {
  const saved = normalizeAuthorStyle(value)
  const [text, setText] = useState('')
  const [tooShort, setTooShort] = useState(false)
  const id = useId()

  const measure = () => {
    const style = measureAuthorStyle(text)
    setTooShort(!style)
    if (!style) return
    setText('')
    onChange(style)
  }

  return (
    <div className="pis-author-style" role="group" aria-labelledby={`${id}-title`}>
      <p className="pis-author-style-title" id={`${id}-title`}>Moj stil pisanja (neobavezno)</p>
      {saved && <>
        <p role="status">Katedra slijedi navike iz tvog teksta: rečenica oko {saved.median} riječi, odlomak oko {saved.paragraphSentences} rečenica{saved.connectives.length ? `, česti veznici ${saved.connectives.join(', ')}` : ''}.</p>
        <button type="button" onClick={() => onChange(undefined)}>Ukloni moj stil</button>
      </>}
      <label htmlFor={`${id}-text`}>{saved ? 'Zamijeni drugim tekstom' : 'Zalijepi tekst koji si ranije sam napisao ili napisala'}</label>
      <textarea id={`${id}-text`} rows={4} value={text} aria-describedby={`${id}-note`} onChange={(event) => { setText(event.target.value); setTooShort(false) }} />
      <p id={`${id}-note`}>Najmanje {AUTHOR_STYLE_MIN_WORDS} riječi. Tekst ostaje u pregledniku, spremaju se samo mjere. Pravila fakulteta imaju prednost.</p>
      {tooShort && <p role="alert">Premalo je cjelovitih rečenica za mjerenje. Dodaj još teksta, bez popisa literature i tablica.</p>}
      <button type="button" disabled={!text.trim()} onClick={measure}>Izmjeri moj stil</button>
    </div>
  )
}
