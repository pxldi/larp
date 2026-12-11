// The Forge page (sidebar entry, off by default): the person's open pull and merge requests and the reviews
// asked of them, on github.com (gh search) and the GitLab in Settings. Asked when it shows and every few minutes
// while the window is visible. A row whose PR belongs to a session opens that session.
import { ArrowUpRight, GitPullRequest, GitPullRequestDraft, Inbox, RefreshCw, UserCheck } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { ForgeInbox, ForgeItem } from '../../../../shared/forge.mts'
import type { Session } from '../../../../shared/protocol'
import { useShown } from '@/lib/shown'
import { useReducedMotionConfig } from 'motion/react'
import { Grow, useArrival } from './Expand'

const EVERY_MS = 3 * 60_000

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (!Number.isFinite(s)) return ''
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`
  if (s < 86400) return `${Math.round(s / 3600)}h`
  return `${Math.round(s / 86400)}d`
}

export function ForgePage({ sessions, onOpen }: { sessions: Record<string, Session>; onOpen: (id: string) => void }) {
  const [inbox, setInbox] = useState<ForgeInbox | null>(null)
  const [busy, setBusy] = useState(false)
  const [n, setN] = useState(0)
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  useEffect(() => {
    const h = (): void => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', h)
    return () => document.removeEventListener('visibilitychange', h)
  }, [])
  // A tab its pane keeps hidden does not ask; shown again, it asks when the last answer is due.
  const shown = useShown()
  const asked = useRef({ at: 0, n: -1 })
  useEffect(() => {
    if (!visible || !shown) return
    let live = true
    let t: ReturnType<typeof setTimeout> | undefined
    const run = async (): Promise<void> => {
      setBusy(true)
      const r = await window.forge.inbox().catch((e: Error): ForgeInbox => ({ mine: [], review: [], notes: [e.message] }))
      // An answer that came after the tab hid is dropped, and the next show asks again.
      if (!live) return
      asked.current = { at: Date.now(), n }
      setBusy(false)
      setInbox(r)
      t = setTimeout(run, EVERY_MS)
    }
    const due = asked.current.n === n ? asked.current.at + EVERY_MS - Date.now() : 0
    if (due > 0) t = setTimeout(run, due)
    else void run()
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [visible, shown, n])
  const now = Date.now()
  // The app's motion choice and the desktop's, as motion reads them; `motion-safe:` saw the desktop's only.
  const still = !!useReducedMotionConfig()
  // Fades in once, when the first answer comes; the answers every few minutes after it change rows in place.
  const arrival = useArrival(!!inbox)
  // GitHub's PR of a session is in its record (the daemon reads it for the sidebar).
  const sessionOf = (it: ForgeItem): Session | undefined => Object.values(sessions).find((s) => s.pr?.url === it.url && !s.archived)
  return (
    <div data-forge-page className="h-full overflow-y-auto bg-bg">
      <div className="mx-auto max-w-[760px] px-6 py-6">
        <div className="mb-5 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-semibold text-fg">Forge</h2>
            <p className="mt-0.5 text-[12px] text-fg-3">Your open pull and merge requests, and the reviews asked of you.</p>
          </div>
          <button
            aria-label="Refresh"
            onClick={() => setN((x) => x + 1)}
            className="grid size-8 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <RefreshCw size={14} className={busy && !still ? 'animate-spin' : ''} />
          </button>
        </div>
        {/* The skeleton gives way to the sections with a fade, and the page grows to their height. */}
        <Grow>
        {!inbox ? (
          <div className="space-y-2">
            <div className="skel h-12 rounded-xl" />
            <div className="skel h-12 rounded-xl" />
          </div>
        ) : (
          <div className={arrival}>
            <Section title="Review requests" icon={<UserCheck size={13} />} items={inbox.review} empty="Nobody waits for your review." now={now} sessionOf={sessionOf} onOpen={onOpen} />
            <Section title="Yours" icon={<GitPullRequest size={13} />} items={inbox.mine} empty="No open pull or merge request of yours." now={now} sessionOf={sessionOf} onOpen={onOpen} />
            {inbox.notes.length > 0 && (
              <div className="mt-5 space-y-1">
                {inbox.notes.map((n) => (
                  <p key={n} data-forge-note className="text-[11.5px] text-fg-3">
                    {n}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
        </Grow>
      </div>
    </div>
  )
}

function Section({
  title,
  icon,
  items,
  empty,
  now,
  sessionOf,
  onOpen
}: {
  title: string
  icon: ReactNode
  items: ForgeItem[]
  empty: string
  now: number
  sessionOf: (it: ForgeItem) => Session | undefined
  onOpen: (id: string) => void
}) {
  return (
    <section className="mt-5 first:mt-0">
      <h3 className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-medium text-fg-3">
        {icon} {title}
        {items.length > 0 && <span className="tabular-nums">· {items.length}</span>}
      </h3>
      {items.length ? (
        <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {items.map((it) => {
            const s = sessionOf(it)
            const Icon = it.state === 'draft' ? GitPullRequestDraft : GitPullRequest
            return (
              <div key={it.url} data-forge-item={it.kind} className="flex items-center gap-3 px-3 py-2.5">
                <Icon size={14} className="shrink-0" style={{ color: it.state === 'draft' ? 'var(--muted)' : 'var(--ok)' }} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] text-fg">
                    {it.title} <span className="text-fg-3 tabular-nums">{it.kind === 'github' ? '#' : '!'}{it.number}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11.5px] text-fg-3">
                    {it.project}
                    {it.author ? ` · ${it.author}` : ''}
                    {it.updatedAt ? ` · ${ago(it.updatedAt, now)}` : ''}
                    {it.state === 'draft' ? ' · draft' : ''}
                  </div>
                </div>
                {s && (
                  <button
                    onClick={() => onOpen(s.id)}
                    className="h-7 shrink-0 rounded-lg border border-line-strong px-2 text-[11.5px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
                  >
                    {s.key ?? s.name}
                  </button>
                )}
                  <button
                    aria-label="Open in your browser"
                    onClick={() => window.larp.openExternal(it.url)}
                    className="grid size-7 shrink-0 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg"
                  >
                    <ArrowUpRight size={13} />
                  </button>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border border-dashed border-line-strong px-3 py-2.5 text-[12px] text-fg-3">
          <Inbox size={13} /> {empty}
        </div>
      )}
    </section>
  )
}
