'use client'

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

/**
 * Keeps the writing caret in view while text streams in, and lets go the moment the user scrolls up.
 * `follow` flips off on upward wheel/touch/keyboard intent and back on when the user asks to resume.
 */
export function useAutoFollow(containerRef: RefObject<HTMLElement | null>, signal: unknown, reducedMotion: boolean) {
  const [following, setFollowing] = useState(true)
  const followingRef = useRef(true)
  const touchY = useRef<number | null>(null)

  const setFollow = useCallback((value: boolean) => { followingRef.current = value; setFollowing(value) }, [])

  const scrollToCaret = useCallback((smooth: boolean) => {
    const container = containerRef.current
    if (!container) return
    const caret = container.querySelector<HTMLElement>('[data-live-caret]')
    if (!caret) return
    const containerBox = container.getBoundingClientRect()
    const caretBox = caret.getBoundingClientRect()
    const top = container.scrollTop + (caretBox.bottom - containerBox.top) - container.clientHeight * 0.72
    container.scrollTo?.({ top: Math.max(0, top), behavior: smooth && !reducedMotion ? 'smooth' : 'auto' })
  }, [containerRef, reducedMotion])

  useEffect(() => {
    if (followingRef.current) scrollToCaret(true)
  }, [signal, scrollToCaret])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const stop = () => { if (followingRef.current) setFollow(false) }
    const onWheel = (event: WheelEvent) => { if (event.deltaY < 0) stop() }
    const onTouchStart = (event: TouchEvent) => { touchY.current = event.touches[0]?.clientY ?? null }
    const onTouchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY
      if (touchY.current !== null && y !== undefined && y - touchY.current > 6) stop()
    }
    const onKey = (event: KeyboardEvent) => { if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) stop() }
    container.addEventListener('wheel', onWheel, { passive: true })
    container.addEventListener('touchstart', onTouchStart, { passive: true })
    container.addEventListener('touchmove', onTouchMove, { passive: true })
    container.addEventListener('keydown', onKey)
    return () => {
      container.removeEventListener('wheel', onWheel)
      container.removeEventListener('touchstart', onTouchStart)
      container.removeEventListener('touchmove', onTouchMove)
      container.removeEventListener('keydown', onKey)
    }
  }, [containerRef, setFollow])

  const resume = useCallback(() => { setFollow(true); scrollToCaret(true) }, [scrollToCaret, setFollow])
  return { following, resume, pause: () => setFollow(false) }
}
