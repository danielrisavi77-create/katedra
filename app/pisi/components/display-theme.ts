// Boje prikaza u uređivaču. TipTap čvor sam po sebi ne zna za izgled rada, pa ga čita odavde i ponovno se crta kad
// student promijeni paletu; uređivač se pritom ne gradi iznova i povijest poništavanja ostaje.
import type { NodeViewRenderer } from '@tiptap/react'
import { DOMSerializer, type DOMOutputSpec } from '@tiptap/pm/model'

import { effectiveColors, effectiveTableLook, INK, parseColors, seriesOf, tableColors, type ColorsValue, type DisplayRule, type DisplayStyleV1 } from '../../../lib/manuscript/palette'

export interface DisplayThemeValue { style?: DisplayStyleV1; rule?: DisplayRule }
export interface DisplayTheme {
  get: () => DisplayThemeValue
  set: (value: DisplayThemeValue) => void
  subscribe: (listener: () => void) => () => void
}

export function createDisplayTheme(initial: DisplayThemeValue = {}): DisplayTheme {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set: (next) => {
      if (next.style === value.style && next.rule === value.rule) return
      value = next
      listeners.forEach((listener) => listener())
    },
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}

export interface DisplayExtensionOptions { theme: DisplayTheme | null }

export const themedColors = (own: unknown, theme: DisplayTheme | null): ColorsValue => effectiveColors({ own: parseColors(own), ...theme?.get() })

/** Atributi tablice: izgled i boje kao CSS varijable; bez izbora ostaje dosadašnji izgled iz pisi.css. */
export function tableTheme(own: unknown, theme: DisplayTheme | null): Record<string, string> {
  const colors = themedColors(own, theme)
  const { style, rule } = theme?.get() ?? {}
  const look = effectiveTableLook(colors, style, rule)
  if (look === 'mreza') return {}
  const palette = tableColors(seriesOf(colors) ?? [INK])
  return look === 'crte'
    ? { 'data-look': 'crte' }
    : { 'data-look': 'obojeno', style: `--pis-t-head:${palette.header};--pis-t-text:${palette.headerText};--pis-t-band:${palette.band}` }
}

/** Zajednički atribut iznimke boja; `undefined` ne ulazi u JSON, pa stari čvorovi ostaju znak po znak isti. */
export const colorsAttribute = {
  default: undefined,
  parseHTML: (element: HTMLElement) => parseColors(element.getAttribute('data-colors')) ?? undefined,
  renderHTML: (attributes: Record<string, unknown>) => (attributes.colors ? { 'data-colors': String(attributes.colors) } : {}),
}

/** Prikaz čvora koji se pri promjeni palete crta iznova iz istog opisa kao i HTML; bez teme vrijedi obični prikaz. */
export function themedNodeView(theme: DisplayTheme | null, spec: (attrs: Record<string, unknown>) => DOMOutputSpec): NodeViewRenderer | null {
  if (!theme) return null
  return ({ node }) => {
    const draw = () => DOMSerializer.renderSpec(document, spec(node.attrs)).dom as HTMLElement
    const dom = draw()
    const unsubscribe = theme.subscribe(() => {
      const next = draw()
      dom.replaceChildren(...Array.from(next.childNodes))
      for (const name of ['style', 'data-look']) {
        const value = next.getAttribute(name)
        if (value === null) dom.removeAttribute(name)
        else dom.setAttribute(name, value)
      }
    })
    return { dom, destroy: unsubscribe }
  }
}
