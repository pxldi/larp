// Parts of a view that change height or arrive after a wait: they slide to the new height or fade in, instead of
// jumping. Opening and closing a part is Reveal's job (Reveal.tsx).
import { PresenceContext, useReducedMotionConfig } from 'motion/react'
import { type ReactNode, useContext, useLayoutEffect, useMemo, useRef } from 'react'
import { usePref } from '@/lib/prefs'
import { EXPAND, quiet } from '@/lib/viewmotion.mts'

/**
 * Follows its content's height with a short slide instead of a jump. The box keeps its own height (auto); a
 * Web Animation only plays the way from the old height to the new one, so React and motion never see it.
 */
export function Grow({ children, className }: { children: ReactNode; className?: string }) {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const zen = usePref('zen')
  const still = !!useReducedMotionConfig()
  const keep = useRef({ zen, still })
  keep.current = { zen, still }
  useLayoutEffect(() => {
    const box = outer.current
    const el = inner.current
    if (!box || !el) return
    let last = el.getBoundingClientRect().height
    let run: Animation | null = null
    const ro = new ResizeObserver(() => {
      const h = el.getBoundingClientRect().height
      if (h === last) return
      // From where the box is now: a change in the middle of a slide carries on from there.
      const from = run?.playState === 'running' ? box.getBoundingClientRect().height : last
      last = h
      run?.cancel()
      run = null
      if (keep.current.still || quiet(keep.current.zen) || !box.isConnected) return
      run = box.animate([{ height: `${from}px` }, { height: `${h}px` }], { duration: EXPAND.duration * 1000, easing: 'cubic-bezier(0.2, 0, 0, 1)' })
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      run?.cancel()
    }
  }, [])
  return (
    <div ref={outer} className={['overflow-hidden', className ?? ''].join(' ')}>
      <div ref={inner}>{children}</div>
    </div>
  )
}

/**
 * The `fade-in` class for content that just came (a page's answer, a note in place of a page), or nothing.
 * Decided once when it comes, so a later render does not start the fade over content already there; in zen it
 * just appears unless the user just asked for it.
 */
export function useArrival(here: boolean): string | undefined {
  const zen = usePref('zen')
  const fade = useRef<boolean | null>(null)
  fade.current = !here ? null : (fade.current ?? !quiet(zen))
  return fade.current ? 'fade-in' : undefined
}

/**
 * Lets the motion parts inside a child of `AnimatePresence initial={false}` play their own entrance. Motion hands
 * that `initial: false` to everything under the child for as long as it lives, so a dot that pops in later, or a
 * card's first-paint stagger, would just appear. Presence itself (useIsPresent, exits) is kept.
 */
export function Fresh({ children }: { children: ReactNode }) {
  const ctx = useContext(PresenceContext)
  const value = useMemo(() => (ctx && ctx.initial === false ? { ...ctx, initial: undefined } : ctx), [ctx])
  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>
}
