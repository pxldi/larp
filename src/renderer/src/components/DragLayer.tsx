// What a drag looks like: a pill that follows the cursor with a little lag, and a preview of where the
// tab will land that glides between panes, sides and tab slots.
import { AnimatePresence, motion, useMotionValue, useSpring } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { type DragItem, lastDrop, type Target, useDrag } from '@/lib/drag'
import { reducedMotion } from '@/lib/prefs'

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

  // Dropped: the pill glides onto the tab it became, then fades. A cancelled drag fades where it is.
  const item = useRef<DragItem | null>(null)
  if (d) item.current = d.item
  const [landing, setLanding] = useState<DragItem | null>(null)
  const dragging = !!d
  useEffect(() => {
    if (dragging) return setLanding(null)
    const drop = lastDrop()
    if (!drop || drop.item !== item.current || reducedMotion()) return
    setLanding(drop.item)
    let off = 0
    // The tab is in its pane after the layout change renders.
    const raf = requestAnimationFrame(() => {
      const el = landingTab(drop.item, drop.target)
      if (el) {
        const r = el.getBoundingClientRect()
        x.set(r.left)
        y.set(r.top)
      }
      off = window.setTimeout(() => setLanding(null), el ? 180 : 0)
    })
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(off)
    }
  }, [dragging, x, y])
  const pill = d?.item ?? landing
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
        {t && (t.kind === 'project' || t.kind === 'group') && (
          <motion.div
            key="project"
            data-overlay
            className="pointer-events-none fixed z-[90] rounded-lg border border-brand/70 bg-brand/[0.08]"
            initial={{ opacity: 0, ...t.box }}
            animate={{ opacity: 1, ...t.box }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            transition={glide}
          />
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
        {pill && (
          <motion.div
            key="pill"
            data-overlay
            className="pointer-events-none fixed top-0 left-0 z-[95] flex items-center gap-2 rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px] font-medium text-fg shadow-[var(--shadow-lift)]"
            style={{ x: sx, y: sy }}
            initial={{ opacity: 0, scale: 0.85, rotate: 0 }}
            animate={{ opacity: 1, scale: 1, rotate: d ? -1.5 : 0 }}
            exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
            transition={{ type: 'spring', stiffness: 600, damping: 30 }}
          >
            <span className="size-2 rounded-full" style={{ background: pill.color ?? 'var(--muted)' }} />
            {pill.label}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

/** The tab a drop made: in the target pane if it has one, else in a shown pane other than the one it left. */
function landingTab(item: DragItem, t: Target): HTMLElement | null {
  // Onto a project's header: the row moves in the sidebar, no tab to land on.
  if (t.kind === 'project' || t.kind === 'group') return null
  const all = [...document.querySelectorAll<HTMLElement>(`[data-pane]:not([data-pane-hidden]) [data-tab="${CSS.escape(item.id)}"]`)].filter(
    (el) => getComputedStyle(el).pointerEvents !== 'none'
  )
  const pane = (el: HTMLElement): string | undefined => el.closest<HTMLElement>('[data-pane]')?.dataset.pane
  return all.find((el) => pane(el) === t.pane) ?? all.find((el) => pane(el) !== item.from) ?? all[0] ?? null
}
