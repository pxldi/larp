import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Issue } from '../../../../shared/board'
import { isTicketKey } from '../../../../shared/keys.mts'
import { IconContext } from './context'
import { ProgressPie } from './Card'
import { epicColor, StatusIcon, statusLook, TypeIcon, UserAvatar } from './icons'

const fetched = new Map<string, Promise<{ issue: Issue; icons: Record<string, string> }>>()

/** The ticket key an element stands for: anything marked `data-ticket-key`, and links to a ticket of a tracker. */
function keyOf(el: Element, keyIn: (href: string | null) => string | null): { key: string; el: Element } | null {
  const t = el.closest('[data-ticket-key], a[href]')
  if (!t) return null
  const key = t.getAttribute('data-ticket-key') ?? keyIn(t.getAttribute('href'))
  return isTicketKey(key) ? { key, el: t } : null
}

interface Props {
  /** Tickets I already have (board and sub-tasks). */
  lookup: (key: string) => Issue | undefined
  progress: Record<string, { done: number; total: number }>
  /** The tracker a key belongs to, to fetch tickets that are not on a board. */
  trackerFor: (key: string) => string | null
  /** The icons of that key's board. */
  iconsFor: (key: string) => Record<string, string>
  /** The ticket a link points to. */
  keyIn: (href: string | null) => string | null
}

/** Hover a ticket key anywhere: a small card with what the ticket is and where it stands. */
export function HoverPreview({ lookup, progress, trackerFor, iconsFor, keyIn }: Props) {
  const [at, setAt] = useState<{ key: string; rect: DOMRect } | null>(null)
  const [remote, setRemote] = useState<{ issue: Issue; icons: Record<string, string> } | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const lookupRef = useRef(lookup)
  lookupRef.current = lookup
  const keyInRef = useRef(keyIn)
  keyInRef.current = keyIn
  const trackerRef = useRef(trackerFor)
  trackerRef.current = trackerFor

  useEffect(() => {
    const over = (e: MouseEvent): void => {
      const hit = e.target instanceof Element ? keyOf(e.target, keyInRef.current) : null
      if (!hit) return
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setAt({ key: hit.key, rect: hit.el.getBoundingClientRect() }), 380)
    }
    const out = (e: MouseEvent): void => {
      const from = e.target instanceof Element ? keyOf(e.target, keyInRef.current) : null
      const to = e.relatedTarget instanceof Element ? keyOf(e.relatedTarget, keyInRef.current) : null
      if (from && to?.el === from.el) return
      window.clearTimeout(timer.current)
      if (from) setAt(null)
    }
    const hide = (): void => {
      window.clearTimeout(timer.current)
      setAt(null)
    }
    document.addEventListener('mouseover', over)
    document.addEventListener('mouseout', out)
    document.addEventListener('mousedown', hide, true)
    document.addEventListener('scroll', hide, true)
    return () => {
      document.removeEventListener('mouseover', over)
      document.removeEventListener('mouseout', out)
      document.removeEventListener('mousedown', hide, true)
      document.removeEventListener('scroll', hide, true)
    }
  }, [])

  const local = at ? lookupRef.current(at.key) : undefined
  useEffect(() => {
    setRemote(null)
    if (!at || local) return
    let alive = true
    let p = fetched.get(at.key)
    const tracker = trackerRef.current(at.key)
    if (!p && tracker) {
      p = window.board.issue(tracker, at.key)
      fetched.set(at.key, p)
      p.catch(() => fetched.delete(at.key))
    }
    p?.then((r) => alive && setRemote(r)).catch(() => {})
    return () => {
      alive = false
    }
  }, [at, local])

  const issue = local ?? (remote?.issue.key === at?.key ? remote?.issue : undefined)
  const icons = at ? iconsFor(at.key) : NO_ICONS
  const W = 340
  const pos = at
    ? {
        left: Math.max(12, Math.min(at.rect.left, innerWidth - W - 12)),
        top: at.rect.bottom + 8 + 170 > innerHeight ? undefined : at.rect.bottom + 8,
        bottom: at.rect.bottom + 8 + 170 > innerHeight ? innerHeight - at.rect.top + 8 : undefined
      }
    : null

  return createPortal(
    <AnimatePresence>
      {at && pos && (
        <motion.div
          key={at.key}
          initial={{ opacity: 0, y: 4, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.08 } }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          data-overlay
          className="pointer-events-none fixed z-[70] rounded-xl border border-line-strong bg-surface p-3.5 shadow-[var(--shadow-lift)]"
          style={{ width: W, ...pos }}
        >
          <IconContext.Provider value={remote ? { ...icons, ...remote.icons } : icons}>
            {issue ? <Body issue={issue} progress={progress[issue.key]} known={!!local} /> : <Loading k={at.key} />}
          </IconContext.Provider>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  )
}

function Body({
  issue,
  progress,
  known
}: {
  issue: Issue
  progress?: { done: number; total: number }
  known: boolean
}) {
  const look = statusLook(issue.statusName, issue.statusCategory)
  return (
    <>
      <div className="flex items-center gap-1.5 text-[11.5px] text-fg-3">
        <TypeIcon type={issue.type} url={issue.typeIcon} size={14} />
        <span className="font-mono font-medium">{issue.key}</span>
        <span className="ml-auto flex items-center gap-1.5 rounded-full border border-line px-2 py-[1px] text-[11px] text-fg-2">
          <StatusIcon look={look} size={12} />
          {issue.statusName}
        </span>
      </div>
      <div className="mt-1.5 line-clamp-3 text-[13px] leading-[1.42] font-[520] text-fg">{issue.summary}</div>
      <div className="mt-2.5 flex items-center gap-2 text-[11.5px] text-fg-3">
        {issue.assignee ? (
          <>
            <UserAvatar name={issue.assignee} url={issue.avatar} size={16} hint={false} />
            <span className="truncate text-fg-2">{issue.mine ? 'Me' : issue.assignee}</span>
          </>
        ) : (
          <span>Unassigned</span>
        )}
        {issue.parent && (
          <span className="flex min-w-0 items-center gap-1.5">
            ·
            {!issue.subtask && (
              <span data-zen-grey className="size-[7px] shrink-0 rounded-full" style={{ background: epicColor(issue.parent.key) }} />
            )}
            <span className="truncate">{issue.parent.summary}</span>
          </span>
        )}
        {progress && (
          <span className="ml-auto flex shrink-0 items-center gap-1 tabular-nums">
            <ProgressPie done={progress.done} total={progress.total} />
            {progress.done}/{progress.total}
          </span>
        )}
      </div>
      {!known && <div className="mt-2 text-[11px] text-fg-3/80">Not on your board · click opens Jira</div>}
    </>
  )
}

function Loading({ k }: { k: string }) {
  return (
    <div className="space-y-2">
      <div className="font-mono text-[11.5px] text-fg-3">{k}</div>
      <div className="skeleton h-3 w-4/5 rounded" />
      <div className="skeleton h-3 w-1/2 rounded" />
    </div>
  )
}

const NO_ICONS: Record<string, string> = {}
