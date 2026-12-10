// A card dropped onto a chat does not fly back to the board: a ghost of it shrinks into that chat's input
// box (where its chip appears) and fades, while the card is simply back on the board.
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'

type Fly = { id: number; key: string; title: string; from: { left: number; top: number; width: number; height: number }; to: { left: number; top: number } }

let n = 0
const subs = new Set<(f: Fly) => void>()

export function flyTicket(key: string, title: string, from: Fly['from'], pane: string): void {
  // The pane keeps hidden tabs mounted, each with its own input box: the one shown is the one to fly to.
  const box = [...document.querySelectorAll(`[data-pane="${CSS.escape(pane)}"] [data-composer]`)]
    .find((el) => el.checkVisibility({ visibilityProperty: true }))
    ?.getBoundingClientRect()
  const to = box ? { left: box.left + 16, top: box.top + 10 } : { left: from.left, top: from.top + 40 }
  for (const f of subs) f({ id: ++n, key, title, from, to })
}

export function TicketGhost() {
  const [flies, setFlies] = useState<Fly[]>([])
  useEffect(() => {
    const f = (x: Fly): void => setFlies((l) => [...l, x])
    subs.add(f)
    return () => void subs.delete(f)
  }, [])
  return (
    <AnimatePresence>
      {flies.map((f) => (
        <motion.div
          key={f.id}
          data-overlay
          className="pointer-events-none fixed z-[95] origin-top-left overflow-hidden rounded-[10px] border border-brand/50 bg-surface p-2.5 shadow-[var(--shadow-lift)]"
          style={{ width: f.from.width }}
          initial={{ left: f.from.left, top: f.from.top, scale: 1, opacity: 1 }}
          animate={{ left: f.to.left, top: f.to.top, scale: 0.35, opacity: 0, filter: 'blur(1px)' }}
          transition={{ duration: 0.42, ease: [0.4, 0, 0.2, 1] }}
          onAnimationComplete={() => setFlies((l) => l.filter((x) => x.id !== f.id))}
        >
          <div className="font-mono text-[11px] font-medium text-fg-3">{f.key}</div>
          <div className="mt-1 line-clamp-2 text-[13px] font-medium text-fg">{f.title}</div>
        </motion.div>
      ))}
    </AnimatePresence>
  )
}
