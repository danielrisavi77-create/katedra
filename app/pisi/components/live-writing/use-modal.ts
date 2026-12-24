'use client'

import { useEffect, useRef, type RefObject } from 'react'

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])'

/**
 * Modalni sloj unutar studija: Tab ostaje u sloju, Escape ga zatvara, a studio ispod (s vlastitim hvatanjem fokusa) te
 * tipke ne vidi. Kad se nad slojem otvori drugi prozor (npr. tablica), tipke pripadaju njemu.
 */
export function useModal(ref: RefObject<HTMLElement | null>, onClose: () => void): void {
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ref.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      const root = ref.current
      if (!root || (event.key !== 'Escape' && event.key !== 'Tab')) return
      const open = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')).at(-1)
      if (open && open !== root) return
      event.stopPropagation()
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); return }
      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((item) => item.getAttribute('tabindex') !== '-1')
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!root.contains(active) || active === root) { event.preventDefault(); (event.shiftKey ? last : first).focus() }
      else if (event.shiftKey && active === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => { document.removeEventListener('keydown', onKeyDown, true); previous?.focus() }
  }, [ref])
}
