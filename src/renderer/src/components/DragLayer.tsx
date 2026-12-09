// What a drag looks like: a pill that follows the cursor with a little lag, and a preview of where the
// tab will land that glides between panes, sides and tab slots.
import { AnimatePresence, motion, useMotionValue, useSpring } from 'motion/react'
import { useEffect } from 'react'
import { type Target, useDrag } from '@/lib/drag'

const LABEL: Record<string, string> = {
  center: 'Open here',
  left: 'Split left',
  right: 'Split right',
  top: 'Split up',
  bottom: 'Split down'
}

const glide = { type: 'spring', stiffness: 520, damping: 42, mass: 0.7 } as const

export function DragLayer() {
  const d = useDrag()
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const sx = useSpring(x, { stiffness: 900, damping: 50, mass: 0.4 })
  const sy = useSpring(y, { stiffness: 900, damping: 50, mass: 0.4 })
  useEffect(() => {
    if (!d) return
    x.set(d.x + 12)
    y.set(d.y + 10)
  }, [d, x, y])

  const t: Target | null = d?.target ?? null
  return (
    <>
      <AnimatePresence>
        {t && t.kind === 'zone' && (
          <motion.div
            key="zone"
            data-overlay
            className="pointer-events-none fixed z-[90] grid place-items-center rounded-xl border border-brand/70 bg-brand/[0.08]"
            initial={{ opacity: 0, ...t.box, scale: 0.98 }}
            animate={{ opacity: 1, ...t.box, scale: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            transition={glide}
          >
            <motion.span
              key={t.zone}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-full border border-brand/40 bg-surface px-2.5 py-1 text-[11.5px] font-medium text-fg-2 shadow-[var(--shadow-lift)]"
            >
              {LABEL[t.zone]}
            </motion.span>
          </motion.div>
        )}
        {t && t.kind === 'tab' && (
          <motion.div
            key="slot"
            data-overlay
            className="pointer-events-none fixed z-[90] w-[3px] rounded-full bg-brand"
            initial={{ opacity: 0, left: t.x - 1, top: t.box.top + 6, height: t.box.height - 12 }}
            animate={{ opacity: 1, left: t.x - 1, top: t.box.top + 6, height: t.box.height - 12 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={glide}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {d && (
          <motion.div
            key="pill"
            data-overlay
            className="pointer-events-none fixed top-0 left-0 z-[95] flex items-center gap-2 rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px] font-medium text-fg shadow-[var(--shadow-lift)]"
            style={{ x: sx, y: sy }}
            initial={{ opacity: 0, scale: 0.85, rotate: 0 }}
            animate={{ opacity: 1, scale: 1, rotate: -1.5 }}
            exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
            transition={{ type: 'spring', stiffness: 600, damping: 30 }}
          >
            <span className="size-2 rounded-full" style={{ background: d.item.color ?? 'var(--muted)' }} />
            {d.item.label}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
