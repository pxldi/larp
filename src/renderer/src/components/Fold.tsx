// Parts that open and close in place (a run of tool calls, a call's detail, the composer's pieces) grow and shrink
// the way the working line does: height and opacity together, 0.2 s. Under reduced motion they only fade in and
// go at once; in zen they move only right after my own press or key.
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { useLayoutEffect, useRef } from 'react'
import { getPref, reducedMotion } from '@/lib/prefs'
import { actedWithin } from '@/lib/zen.mts'

export const FOLD = { duration: 0.2, ease: [0.2, 0, 0, 1] } as const

/** Whether a change shows at once: zen, and I did not just press or type something that caused it. */
export function still(): boolean {
  return getPref('zen') && !actedWithin(performance.now())
}

type How = { none: boolean; reduce: boolean }
const variants = {
  shut: (h: How) =>
    h.none || h.reduce ? { opacity: 0, height: 0, transition: { duration: 0 } } : { opacity: 0, height: 0, transition: FOLD },
  open: (h: How) => (h.none ? { opacity: 1, height: 'auto', transition: { duration: 0 } } : h.reduce ? { opacity: 1, height: 'auto', transition: { height: { duration: 0 }, opacity: FOLD } } : { opacity: 1, height: 'auto', transition: FOLD })
}

/**
 * Its children while `open`, growing in from no height and shrinking away. `clip`: "always" keeps overflow
 * hidden (content that scrolls inside anyway); "moving" clips only while it moves, so shadows and bubbles that
 * stick out of it (the composer's) show at rest.
 */
export function Fold({
  open,
  children,
  className,
  clip = 'always',
  initial = false,
  ...rest
}: {
  open: boolean
  children: React.ReactNode
  className?: string
  clip?: 'always' | 'moving'
  /** Grow in when it mounts open, too (by default only a later open does). */
  initial?: boolean
} & Record<`data-${string}`, string | undefined>) {
  const reduce = !!useReducedMotionConfig()
  const how: How = { none: still(), reduce }
  const el = useRef<HTMLDivElement>(null)
  return (
    <AnimatePresence initial={initial} custom={how}>
      {open && (
        <motion.div
          key="fold"
          ref={el}
          custom={how}
          variants={variants}
          initial="shut"
          animate="open"
          exit="shut"
          style={{ overflow: clip === 'always' ? 'hidden' : undefined }}
          onAnimationStart={() => clip === 'moving' && el.current && (el.current.style.overflow = 'hidden')}
          onAnimationComplete={(v) => clip === 'moving' && v === 'open' && el.current && (el.current.style.overflow = '')}
          className={className}
          {...rest}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/**
 * Animates an element's height from `from` to its height now (px), clipped while it moves; for a change made
 * in place (a line clamp let go). Nothing under reduced motion or in zen without my input.
 */
export function tweenHeight(el: HTMLElement | null, from: number, done?: () => void): void {
  if (!el) return done?.()
  const to = el.getBoundingClientRect().height
  if (Math.abs(to - from) < 1 || reducedMotion() || still()) return done?.()
  const overflow = el.style.overflow
  el.style.overflow = 'hidden'
  const a = el.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: FOLD.duration * 1000, easing: `cubic-bezier(${FOLD.ease.join(',')})` })
  a.onfinish = a.oncancel = () => {
    el.style.overflow = overflow
    done?.()
  }
}

/**
 * For a block that changes its height in place: call `mark()` just before the change; after the render the
 * block's height moves from the marked one to its new one.
 */
export function useHeightTween<T extends HTMLElement>(): [React.RefObject<T | null>, () => void] {
  const ref = useRef<T>(null)
  const from = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (from.current == null) return
    const f = from.current
    from.current = null
    tweenHeight(ref.current, f)
  })
  return [ref, () => void (from.current = ref.current?.getBoundingClientRect().height ?? null)]
}
