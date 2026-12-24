'use client'

import { useEffect, useState, type RefObject } from 'react'

import { MOBILE_LAYOUT_MAX_WIDTH, useMobileLayout } from '../../../../lib/hooks/use-mobile-layout'

/** Uski raspored: mobitel, ili studio ugrađen u stupac uži od mobilne granice. */
export function useCompact(ref: RefObject<HTMLElement | null>): boolean {
  const mobile = useMobileLayout()
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width > 0 && entry.contentRect.width <= MOBILE_LAYOUT_MAX_WIDTH))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return mobile || narrow
}
