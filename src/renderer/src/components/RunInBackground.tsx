// "Run in background" on a running command or subagent: types Ctrl+B into the session's Claude Code, which moves
// its foreground calls to the background and goes on. No key of the app's own: Ctrl+B is the sidebar's key.
import { ArrowDownToLine } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { key } from '@/lib/terms'
import { useShown } from '@/lib/shown'
import { usePref } from '@/lib/prefs'
import { BG_WAIT, bgControl, CTRL_B } from '../../../../shared/background.mts'

// When Ctrl+B last went to each session. The chat row and the working line read the same entry, so after one
// click neither sends the key again while the transcript catches up.
const sent = new Map<string, number>()
const subs = new Set<() => void>()
const subscribe = (cb: () => void): (() => void) => {
  subs.add(cb)
  return () => subs.delete(cb)
}

function send(session: string): void {
  const at = sent.get(session)
  if (at != null && Date.now() - at < BG_WAIT) return
  key(session, CTRL_B)
  sent.set(session, Date.now())
  for (const cb of subs) cb()
}

export function RunInBackground({ session, tool, at, className = '' }: { session: string; tool: string; at?: string; className?: string }) {
  const sentAt = useSyncExternalStore(subscribe, () => sent.get(session) ?? null)
  // This mounts when the call shows as running, so a call that waited on a permission prompt counts from the answer.
  const [shownAt] = useState(() => Date.now())
  const parsed = at ? Date.parse(at) : NaN
  const startedAt = Number.isFinite(parsed) ? Math.min(parsed, shownAt) : shownAt
  const [now, setNow] = useState(() => Date.now())
  const show = bgControl({ tool, startedAt, shownAt, now, sentAt })
  const shown = useShown()
  const zen = usePref('zen')
  useEffect(() => {
    if (!shown) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [shown])
  if (show === 'none') return null
  return (
    <motion.span
      initial={zen ? false : { opacity: 0, width: 0 }}
      animate={{ opacity: 1, width: 'auto' }}
      transition={{ duration: 0.3, ease: [0.2, 0, 0, 1] }}
      className={['flex shrink-0 overflow-hidden', className].join(' ')}
    >
      {show === 'sent' ? (
        <span data-run-bg="sent" className="flex h-6 items-center gap-1 px-1.5 text-[11.5px] whitespace-nowrap text-fg-3">
          <ArrowDownToLine size={12} />
          Running in background
        </span>
      ) : (
        // A span: the chat row around it is a button already.
        <span
          role="button"
          tabIndex={0}
          data-run-bg="button"
          onClick={(e) => {
            e.stopPropagation()
            send(session)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return
            e.preventDefault()
            e.stopPropagation()
            send(session)
          }}
          className="flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] whitespace-nowrap text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg-2 focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:outline-none"
        >
          <ArrowDownToLine size={12} />
          Run in background
        </span>
      )}
    </motion.span>
  )
}
