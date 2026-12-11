// Opening, closing and growing parts of a view by height, the way the working line opens its details.
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { type ReactNode, useLayoutEffect, useRef } from 'react'
import { usePref } from '@/lib/prefs'
import { EXPAND, quiet } from '@/lib/viewmotion.mts'

/**
 * Its children while `open`, unfolding to their height and folding away. Reduced motion keeps only the fade.
 * In zen it moves only right after a press or a key: a list that opens because something happened elsewhere
 * just appears. `grow` also follows later changes of the content's height (a skeleton that turns into rows).
 */
export function Expand({ open, children, className, grow }: { open: boolean; children: ReactNode; className?: string; grow?: boolean }) {
  const zen = usePref('zen')
  const still = !!useReducedMotionConfig()
  const now = quiet(zen)
  // The way out is read when the section closes: AnimatePresence hands `custom` to a child that is leaving.
  const shut = (q: boolean) => ({ opacity: 0, ...(still ? {} : { height: 0 }), transition: q ? { duration: 0 } : EXPAND })
  return (
    <AnimatePresence initial={false} custom={now}>
      {open && (
        <motion.div
          key="open"
          custom={now}
          variants={{ shut, open: { opacity: 1, height: 'auto', transition: still ? { height: { duration: 0 }, default: EXPAND } : EXPAND } }}
          initial={now ? false : 'shut'}
          animate="open"
          exit="shut"
          className={['overflow-hidden', className ?? ''].join(' ')}
        >
          {grow ? <Grow>{children}</Grow> : children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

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
