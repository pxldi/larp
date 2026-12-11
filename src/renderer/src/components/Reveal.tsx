// Small parts that come and go (a confirm line, an error, a notice) fade, and grow or shrink to their height, as the
// working line does (WorkingLine.tsx), instead of popping in and pushing what is below in one frame.
import { actedWithin } from '@/lib/zen.mts'
import { getPref, reducedMotion, usePref } from '@/lib/prefs'
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { type ReactNode, useLayoutEffect, useRef } from 'react'
import { Fresh } from './Grow'

const EASE = [0.2, 0, 0, 1] as const
/** The grow and shrink of Reveal, for motion that goes with it (a pill that glides, a scroll anchor held). */
export const FOLD = { duration: 0.2, ease: EASE } as const

/** Whether a change should just happen: zen without a press or key of mine just before it. */
function useStill(): boolean {
  const zen = usePref('zen')
  return zen && !actedWithin(performance.now())
}

/** The same outside a component's render hooks (an effect, a handler, a check in render). */
export function still(): boolean {
  return getPref('zen') && !actedWithin(performance.now())
}

/**
 * `children` while `show`: grows to its height and fades in, shrinks and fades out. Under reduced motion only the
 * fade; in zen nothing moves unless I just pressed something. `clip`: "always" keeps overflow hidden; "moving"
 * clips only while it moves, so shadows and popovers that stick out of it (the composer's) show at rest.
 * `appear`: grow in when it mounts shown, too.
 */
export function Reveal({
  show,
  children,
  className,
  clip = 'always',
  appear = false,
  ...rest
}: {
  show: boolean
  children: ReactNode
  className?: string
  clip?: 'always' | 'moving'
  appear?: boolean
} & Record<`data-${string}`, string | undefined>) {
  const still = useStill()
  const flat = !!useReducedMotionConfig()
  const shut = flat ? { opacity: 0 } : { opacity: 0, height: 0 }
  const el = useRef<HTMLDivElement>(null)
  const moving = (on: boolean) => () => void (clip === 'moving' && el.current && (el.current.style.overflow = on ? 'hidden' : ''))
  return (
    <AnimatePresence initial={appear}>
      {show && (
        <motion.div
          key="reveal"
          ref={el}
          initial={still ? false : shut}
          animate={{ opacity: 1, height: 'auto' }}
          exit={still ? undefined : shut}
          transition={FOLD}
          onAnimationStart={moving(true)}
          onAnimationComplete={moving(false)}
          className={[clip === 'always' ? 'overflow-hidden' : '', className ?? ''].join(' ')}
          {...rest}
        >
          {/* initial={false} above is for this box only: a part that mounts in it later still makes its entrance. */}
          <Fresh>{children}</Fresh>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** `children` while `show`, fading in and out in place (inline: a span). Zen as in Reveal. */
export function Fade({ show, children, className, inline }: { show: boolean; children: ReactNode; className?: string; inline?: boolean }) {
  const still = useStill()
  const El = inline ? motion.span : motion.div
  return (
    <AnimatePresence initial={false}>
      {show && (
        <El
          key="fade"
          initial={still ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={still ? undefined : { opacity: 0 }}
          transition={{ duration: 0.15, ease: 'easeOut' }}
          className={className}
        >
          {children}
        </El>
      )}
    </AnimatePresence>
  )
}

/**
 * One of several parts in the same place, by `k` (null: none): the old one fades out before the new one fades
 * in, so the two never stand in the flow at once. Zen as in Reveal.
 */
export function Swap({ k, children }: { k: string | null; children: ReactNode }) {
  const still = useStill()
  return (
    <AnimatePresence initial={false} mode="wait">
      {k != null && (
        <motion.div
          key={k}
          initial={still ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={still ? undefined : { opacity: 0 }}
          transition={{ duration: 0.12, ease: 'easeOut' }}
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
