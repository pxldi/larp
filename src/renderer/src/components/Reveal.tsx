// Small parts that come and go (a confirm line, an error, a notice) fade, and grow or shrink to their height, as the
// working line does (WorkingLine.tsx), instead of popping in and pushing what is below in one frame.
import { actedWithin } from '@/lib/zen.mts'
import { usePref } from '@/lib/prefs'
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import type { ReactNode } from 'react'

const EASE = [0.2, 0, 0, 1] as const

/** Whether a change should just happen: zen without a press or key of mine just before it. */
function useStill(): boolean {
  const zen = usePref('zen')
  return zen && !actedWithin(performance.now())
}

/**
 * `children` while `show`: grows to its height and fades in, shrinks and fades out. Under reduced motion only the
 * fade; in zen nothing moves unless I just pressed something.
 */
export function Reveal({ show, children, className }: { show: boolean; children: ReactNode; className?: string }) {
  const still = useStill()
  const flat = !!useReducedMotionConfig()
  const shut = flat ? { opacity: 0 } : { opacity: 0, height: 0 }
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          key="reveal"
          initial={still ? false : shut}
          animate={{ opacity: 1, height: 'auto' }}
          exit={still ? undefined : shut}
          transition={{ duration: 0.2, ease: EASE }}
          className={['overflow-hidden', className ?? ''].join(' ')}
        >
          {children}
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
