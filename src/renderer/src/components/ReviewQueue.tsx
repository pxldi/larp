// The review queue (shared/review-queue.mts) in the app: a section at the top of the Daily tab with one card per
// session whose work is done, and a row in the sidebar's pinned part with the count, shown with the manager off too.
// Each card says what changed (diff stats, PR and CI, results, ticket) and offers Accept, Needs work and Discard.
// The keyboard works while the focus is in the section: j/k move, a/n/x decide.
import { Check, ClipboardCheck, GitPullRequest, MessageSquare, Paperclip, Sparkles, Trash2, Undo2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '../../../../shared/protocol'
import type { Result } from '../../../../shared/session-tools.mts'
import { membership } from '../../../../shared/projects.mts'
import { ACTIONS, type ReviewAction, type ReviewDecision, type ReviewItem, statsText, undoable } from '../../../../shared/review-queue.mts'
import { decide, REVIEW_FOCUS, takeReviewFocus, undoDecision, useReviewQueue, wantReviewFocus } from '@/lib/reviewqueue'
import { DAILY } from '@/lib/layout'
import { useProjects } from '@/lib/projects'
import { ago } from '@/lib/session'
import { usePref } from '@/lib/prefs'
import { layoutTransition } from '@/lib/zen.mts'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { openImage } from './ImageViewer'
import { still } from './Reveal'

const fileUrl = (p: string): string => `adfile://${encodeURI(p)}`
const nameOf = (s: Pick<Session, 'key' | 'name'>): string => s.name || s.key || ''
const hhmm = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function Ci({ s }: { s: Session }) {
  const ci = s.pr?.ci
  if (!ci) return null
  const color = ci.state === 'passed' ? 'text-[var(--ok-text)]' : ci.state === 'failed' ? 'text-[var(--bad-text)]' : 'text-fg-3'
  return (
    <span data-review-ci={ci.state} className={`text-[11px] ${color}`}>
      {ci.state === 'passed' ? 'CI green' : ci.state === 'failed' ? `CI failed${ci.failing.length ? `: ${ci.failing.slice(0, 2).join(', ')}` : ''}` : 'CI running'}
    </span>
  )
}

/** Up to four pictures and videos the session attached, as small thumbnails; other results as a count. */
function Thumbs({ results }: { results: Result[] }) {
  const media = results.filter((r) => r.kind === 'file' && r.path && (r.media === 'image' || r.media === 'video')).slice(-4)
  const others = results.length - media.length
  const images = media.filter((r) => r.media === 'image').map((r) => fileUrl(r.path!))
  if (!results.length) return null
  return (
    <div data-review-results={results.length} className="mt-2 flex items-center gap-1.5">
      {media.map((r) =>
        r.media === 'image' ? (
          <button
            key={r.id}
            onClick={(e) => (e.stopPropagation(), openImage(images, images.indexOf(fileUrl(r.path!))))}
            title={r.title}
            className="h-12 overflow-hidden rounded-md border border-line bg-surface-2"
          >
            <img src={fileUrl(r.path!)} alt={r.title} className="block h-full w-auto max-w-[96px] object-cover" />
          </button>
        ) : (
          <video key={r.id} src={fileUrl(r.path!)} title={r.title} muted preload="metadata" className="h-12 max-w-[96px] rounded-md border border-line bg-surface-2 object-cover" />
        )
      )}
      {others > 0 && (
        <span className="flex items-center gap-1 text-[11px] text-fg-3">
          <Paperclip size={11} />
          {others} {others === 1 ? 'result' : 'results'}
        </span>
      )}
    </div>
  )
}

const btn =
  'flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium outline-none transition-colors focus-visible:ring-1 focus-visible:ring-[var(--border-strong)] disabled:opacity-50'

function Key({ k }: { k: string }) {
  return <kbd className="ml-0.5 font-mono text-[10px] text-fg-3">{k}</kbd>
}

function Card({
  item,
  s,
  project,
  active,
  onFocus,
  onOpen,
  onAct,
  composing,
  setComposing
}: {
  item: ReviewItem
  s: Session
  project: string | null
  active: boolean
  onFocus: () => void
  onOpen: (id: string) => void
  onAct: (a: ReviewAction) => void
  composing: boolean
  /** sent: the comment went out and the card leaves. */
  setComposing: (on: boolean, sent?: boolean) => void
}) {
  const zen = usePref('zen')
  const calm = still()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (composing) box.current?.focus()
  }, [composing])
  const send = async (): Promise<void> => {
    if (!text.trim()) return
    setBusy(true)
    const d = await decide(s.id, nameOf(s), 'again', text)
    setBusy(false)
    if (d) {
      setText('')
      setComposing(false, true)
    }
  }
  const stats = statsText(item.stats)
  const summary = item.note?.text ?? item.summary
  return (
    <motion.div
      layout="position"
      transition={layoutTransition(zen)}
      initial={calm ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={calm ? undefined : { opacity: 0, scale: 0.98 }}
      data-review-card={s.id}
      data-review-active={active ? '' : undefined}
      tabIndex={0}
      onFocus={onFocus}
      className={[
        'mb-2 rounded-xl border bg-surface px-4 py-3 outline-none transition-colors',
        active ? 'border-line-strong' : 'border-line',
        'focus-visible:border-[var(--border-strong)]'
      ].join(' ')}
    >
      <div className="flex min-w-0 items-baseline gap-2">
        <button onClick={() => onOpen(s.id)} className="min-w-0 truncate text-left text-[13px] font-medium text-fg hover:underline">
          {nameOf(s)}
        </button>
        {s.key && s.key !== s.name && <span className="shrink-0 font-mono text-[11px] text-fg-2">{s.key}</span>}
        {project && <span className="shrink-0 truncate text-[11px] text-fg-3">{project}</span>}
        <span className="ml-auto shrink-0 text-[11px] text-fg-3 tabular-nums">{ago(item.at)}</span>
      </div>
      {summary && (
        <p data-review-summary={item.note ? 'manager' : 'reply'} className="mt-1 line-clamp-3 text-[12.5px] leading-snug whitespace-pre-line text-fg-2">
          {item.note && <Sparkles size={11} className="mr-1 inline translate-y-[-1px] text-fg-3" aria-label="The manager's summary" />}
          {summary}
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        {stats && (
          <span data-review-stats="" className="text-[11px] text-fg-3 tabular-nums">
            {item.stats!.files} {item.stats!.files === 1 ? 'file' : 'files'} <span className="text-[var(--ok-text)]">+{item.stats!.added}</span>{' '}
            <span className="text-[var(--bad-text)]">−{item.stats!.removed}</span>
          </span>
        )}
        {s.pr && s.pr.state !== 'closed' && (
          <button data-review-pr={s.pr.number} onClick={() => window.larp.openExternal(s.pr!.url)} className="flex items-center gap-1 text-[11px] text-fg-2 hover:text-fg hover:underline">
            <GitPullRequest size={11} />#{s.pr.number}
            {s.pr.state !== 'open' && <span className="text-fg-3">{s.pr.state}</span>}
          </button>
        )}
        <Ci s={s} />
        {item.why !== 'work' && <span className="text-[11px] text-fg-3">{item.why === 'done' ? 'says it is done' : 'verified by its lead'}</span>}
        {s.archived && <span className="text-[11px] text-fg-3">archived</span>}
      </div>
      <Thumbs results={s.results ?? []} />
      {composing ? (
        <div className="mt-2.5">
          <textarea
            ref={box}
            data-review-comment=""
            value={text}
            rows={3}
            placeholder="What should change? It goes into the session as a message."
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Escape') (e.preventDefault(), setComposing(false))
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (e.preventDefault(), void send())
            }}
            className="w-full resize-y rounded-lg border border-line bg-surface-2/50 px-2.5 py-2 text-[12.5px] text-fg outline-none placeholder:text-fg-3 focus:border-line-strong"
          />
          <div className="mt-1.5 flex items-center justify-end gap-2">
            <span className="mr-auto text-[11px] text-fg-3">Ctrl+Enter sends · Esc cancels</span>
            <button onClick={() => setComposing(false)} className="h-7 rounded-md px-2.5 text-[12px] text-fg-2 hover:bg-surface-2">
              Cancel
            </button>
            <button data-review-send="" disabled={busy || !text.trim()} onClick={() => void send()} className={`${btn} border-line-strong bg-surface-2 text-fg hover:bg-line`}>
              Send
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-2.5 flex items-center gap-2">
          <button data-review-act="accept" onClick={() => onAct('accept')} className={`${btn} border-line-strong bg-surface-2 text-fg hover:bg-line`}>
            <Check size={12} />
            {ACTIONS.accept.label}
            <Key k={ACTIONS.accept.key} />
          </button>
          <button data-review-act="again" onClick={() => onAct('again')} className={`${btn} border-line text-fg-2 hover:bg-surface-2 hover:text-fg`}>
            <MessageSquare size={12} />
            {ACTIONS.again.label}
            <Key k={ACTIONS.again.key} />
          </button>
          <button data-review-act="discard" onClick={() => onAct('discard')} className={`${btn} border-line text-fg-3 hover:bg-surface-2 hover:text-[var(--bad-text)]`}>
            <Trash2 size={12} />
            {ACTIONS.discard.label}
            <Key k={ACTIONS.discard.key} />
          </button>
        </div>
      )}
    </motion.div>
  )
}

function DiscardDialog({ s, onClose, onDiscard }: { s: Session | null; onClose: () => void; onDiscard: (s: Session) => void }) {
  return (
    <Dialog open={!!s} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-review-discard-dialog="" className="max-w-[420px] gap-0 rounded-2xl border-line-strong bg-surface p-0">
        <div className="space-y-2 px-5 pt-4 pb-3">
          <DialogTitle className="text-[15px] font-semibold tracking-[-0.01em]">Discard {s ? nameOf(s) : ''}?</DialogTitle>
          <DialogDescription className="text-[12.5px] leading-[1.5] text-fg-2">
            The session stops and is archived. Its branch, worktree and files stay as they are; nothing is deleted. Undo brings it back.
          </DialogDescription>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <button autoFocus onClick={onClose} className="h-8 rounded-lg px-3 text-[12.5px] text-fg-2 hover:bg-surface-2">
            Cancel
          </button>
          <button
            data-review-discard-confirm=""
            onClick={() => {
              if (s) onDiscard(s)
              onClose()
            }}
            className="h-8 rounded-lg bg-[var(--bad)] px-3.5 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90"
          >
            Discard
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Decisions({ list }: { list: ReviewDecision[] }) {
  const today = new Date().toDateString()
  const shown = list.filter((d) => new Date(d.at).toDateString() === today).slice(0, 5)
  if (!shown.length) return null
  return (
    <div data-review-decisions={shown.length} className="mt-1 px-2">
      {shown.map((d) => (
        <div key={d.id} data-review-decision={d.action} className="flex items-baseline gap-2 py-0.5 text-[11.5px] text-fg-3">
          <span className="tabular-nums">{hhmm(d.at)}</span>
          <span className={['min-w-0 flex-1 truncate', d.undone ? 'line-through' : ''].join(' ')}>
            {d.key ?? d.name} {ACTIONS[d.action].done}
            {d.ticket ? ` · ${d.ticket.key === (d.key ?? d.name) ? '' : `${d.ticket.key} `}→ ${d.ticket.to.name}` : ''}
            {d.held ? ' · waits for its prompt' : ''}
          </span>
          {undoable(d) && (
            <button data-review-undo={d.id} onClick={() => undoDecision(d)} className="flex shrink-0 items-center gap-1 text-fg-3 hover:text-fg">
              <Undo2 size={11} />
              Undo
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

/** The section at the top of the Daily tab. Shown when a card or a decision of today is there. */
export function ReviewSection({ sessions, onOpen }: { sessions: Record<string, Session>; onOpen: (id: string) => void }) {
  const q = useReviewQueue()
  const projects = useProjects()
  const all = useMemo(() => Object.values(sessions), [sessions])
  const member = useMemo(() => membership(all, projects), [all, projects])
  const cards = q.items.flatMap((item) => (sessions[item.session] ? [{ item, s: sessions[item.session] }] : []))
  const [active, setActive] = useState(0)
  const [composing, setComposing] = useState<string | null>(null)
  const [discard, setDiscard] = useState<Session | null>(null)
  const root = useRef<HTMLElement>(null)
  const at = Math.min(active, Math.max(0, cards.length - 1))

  const ids = cards.map((c) => c.s.id)
  const idsNow = useRef(ids)
  idsNow.current = ids
  /** By session id: a card on its way out (exit animation) is still in the DOM at its old place. */
  const focusCard = (i: number): void => {
    const id = idsNow.current[Math.max(0, Math.min(i, idsNow.current.length - 1))]
    const el = id ? root.current?.querySelector<HTMLElement>(`[data-review-card="${CSS.escape(id)}"]`) : null
    el?.focus()
    el?.scrollIntoView({ block: 'nearest' })
  }
  // A decision taken from the keyboard: once its card is gone, the one now at its place takes the keyboard.
  const refocus = useRef<number | null>(null)
  const key = ids.join(' ')
  useEffect(() => {
    if (refocus.current == null) return
    const i = refocus.current
    refocus.current = null
    if (!idsNow.current.length) return
    setActive(Math.min(i, idsNow.current.length - 1))
    focusCard(i)
  }, [key])
  /** After a decision on the card at `i`: focus whatever is at its place once the card has left. */
  const after = (id: string, i: number): void => {
    if (idsNow.current.includes(id)) refocus.current = i
    else requestAnimationFrame(() => focusCard(i))
  }
  // The palette or the sidebar row asked for the queue: the first card takes the keyboard.
  useEffect(() => {
    const go = (): void => {
      if (!takeReviewFocus()) return
      root.current?.scrollIntoView({ block: 'start' })
      setActive(0)
      requestAnimationFrame(() => focusCard(0))
    }
    go()
    window.addEventListener(REVIEW_FOCUS, go)
    return () => window.removeEventListener(REVIEW_FOCUS, go)
  }, [])

  const act = (s: Session, a: ReviewAction): void => {
    if (a === 'again') return setComposing(s.id)
    if (a === 'discard') return setDiscard(s)
    const i = ids.indexOf(s.id)
    void decide(s.id, nameOf(s), 'accept').then((d) => d && after(s.id, i))
  }

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.altKey || e.ctrlKey || e.metaKey || !cards.length) return
    const t = e.target as HTMLElement
    if (t.closest('textarea, input, [contenteditable="true"]')) return
    const k = e.key.toLowerCase()
    if (k === 'j' || k === 'k') {
      e.preventDefault()
      const n = Math.max(0, Math.min(cards.length - 1, at + (k === 'j' ? 1 : -1)))
      setActive(n)
      focusCard(n)
      return
    }
    const a = (Object.keys(ACTIONS) as ReviewAction[]).find((x) => ACTIONS[x].key === k)
    if (!a) return
    e.preventDefault()
    act(cards[at].s, a)
  }

  const todays = q.decisions.some((d) => new Date(d.at).toDateString() === new Date().toDateString())
  if (!cards.length && !todays) return null
  return (
    <section ref={root} data-review-queue={cards.length} onKeyDown={onKey} className="mb-7">
      <h2 className="mb-1.5 flex items-baseline gap-2 px-2 text-[11.5px] font-medium text-fg-3">
        <ClipboardCheck size={12} className="translate-y-[1px]" />
        To review
        <span className="text-fg-3/70 tabular-nums">{cards.length}</span>
        {cards.length > 0 && <span className="ml-auto font-normal text-fg-3/70">j/k move · a/n/x decide</span>}
      </h2>
      {!cards.length && <p className="px-2 pb-1 text-[12.5px] text-fg-3">Nothing waits for your review.</p>}
      <AnimatePresence initial={false}>
        {cards.map(({ item, s }, i) => (
          <Card
            key={s.id}
            item={item}
            s={s}
            project={(() => {
              const id = member.get(s.id)
              return id ? (projects.find((p) => p.id === id)?.name ?? null) : null
            })()}
            active={i === at}
            onFocus={() => setActive(i)}
            onOpen={onOpen}
            onAct={(a) => act(s, a)}
            composing={composing === s.id}
            setComposing={(on, sent) => {
              setComposing(on ? s.id : null)
              if (sent) after(s.id, i)
              else if (!on) requestAnimationFrame(() => focusCard(i))
            }}
          />
        ))}
      </AnimatePresence>
      <Decisions list={q.decisions} />
      <DiscardDialog
        s={discard}
        onClose={() => setDiscard(null)}
        onDiscard={(s) => {
          const i = ids.indexOf(s.id)
          void decide(s.id, nameOf(s), 'discard').then((d) => d && after(s.id, i))
        }}
      />
    </section>
  )
}

const badge = (zen: boolean): string =>
  ['grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] font-semibold tabular-nums', zen ? 'bg-line-strong text-fg-2' : 'bg-[var(--accent)] text-[var(--bg)]'].join(' ')

/** The count on the manager row's Daily button: cards waiting for review. A corner mark, so the row keeps its width. */
export function ReviewBadge({ n }: { n: number }) {
  const zen = usePref('zen')
  if (!n) return null
  return (
    <span
      data-review-badge={n}
      aria-label={`${n} to review`}
      className={[
        'pointer-events-none absolute -top-1.5 -right-2 grid h-3.5 min-w-3.5 place-items-center rounded-full px-[3px] text-[9px] font-semibold tabular-nums',
        zen ? 'bg-line-strong text-fg-2' : 'bg-[var(--accent)] text-[var(--bg)]'
      ].join(' ')}
    >
      {n}
    </span>
  )
}

/** With the manager off, a row in the sidebar's pinned part says how many cards wait and opens the queue in Daily. */
export function ReviewPinRow({ n, rail, onShow }: { n: number; rail: boolean; onShow: (id: string) => void }) {
  const zen = usePref('zen')
  if (!n) return null
  return (
    <button
      data-review-row={n}
      onClick={() => (onShow(DAILY), wantReviewFocus())}
      aria-label={rail ? `To review: ${n}` : undefined}
      className="flex h-8 w-full items-center gap-2.5 rounded-lg px-[13px] text-left text-fg-2 transition-colors hover:bg-surface-2"
    >
      <span className="relative shrink-0 text-fg-3">
        <ClipboardCheck size={14} />
        <span data-rail-part="rail" className="absolute -top-1 -right-1 size-2 rounded-full bg-[var(--accent)]" />
      </span>
      <span data-rail-part="wide" aria-hidden={rail || undefined} className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="text-[12.5px] font-medium">To review</span>
        <span className={`ml-auto ${badge(zen)}`}>{n}</span>
      </span>
    </button>
  )
}
