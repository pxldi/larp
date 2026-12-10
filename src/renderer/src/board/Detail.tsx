import { Hint } from '@/components/ui/tooltip'
import { ArrowUpRight, Check, ChevronDown, ChevronRight, ListChecks, Plus, Sparkles, UserRound, UserX, X } from 'lucide-react'
import { Popover } from 'radix-ui'
import { toast } from 'sonner'
import { AnimatePresence, motion } from 'motion/react'
import NumberFlow from '@number-flow/react'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { describeActivity } from './activity'
import type { Activity, AgentSession, Checklist, Column, Comment, Issue, Person, TrackerInfo } from '../../../../shared/board'
import { IconContext } from './context'
import { cleanErr } from './store'
import { useBoards, useTracker, useTrackerId } from './store'
import { keyInHref } from '../../../../shared/keys.mts'
import { attachmentIdIn } from '../../../../shared/media.mts'
import { toolName } from '../../../../shared/tracker-name.mts'
import { attachmentClick, Attachments, inlineIds, openTicketPictures, usePictures, useAttachments } from './Attachments'
import { AgentBadge } from './AgentBadge'
import { ProgressPie } from './Card'
import { epicColor, PriorityIcon, StatusIcon, statusLook, TypeIcon, UserAvatar } from './icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'

const dt = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })

/** Atlassian's rendered HTML, minus anything active and minus images (they need auth). */
export function sanitize(html: string, site: string, opts: { imagePlaceholders?: boolean } = {}): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  if (opts.imagePlaceholders)
    doc.querySelectorAll('img').forEach((img) => {
      // Images main already embedded stay; anything else would need auth and becomes a placeholder.
      if (/^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/.test(img.getAttribute('src') ?? '')) {
        img.className = img.hasAttribute('data-emoticon') ? 'cf-emoticon' : 'cf-img'
        return
      }
      const span = doc.createElement('span')
      span.className = 'img-ph'
      span.textContent = img.getAttribute('alt') || 'Image'
      img.replaceWith(span)
    })
  else
    doc.querySelectorAll('img').forEach((img) => {
      // A tracker's own file becomes a placeholder the ticket view fills through the tracker's auth.
      const link = img.closest('a')
      const id = attachmentIdIn(img.getAttribute('src'), site) ?? attachmentIdIn(link?.getAttribute('href'), site)
      if (id) {
        const ph = doc.createElement('img')
        ph.className = 'tk-img'
        ph.setAttribute('data-att', id)
        ph.setAttribute('alt', img.getAttribute('alt') ?? '')
        img.replaceWith(ph)
        return
      }
      // Any other picture of the tracker would need its auth: a placeholder with its name. One from another
      // host becomes a link to it. Emoticons and pictures that are already inside a link go.
      if (link || /emoticon/.test(img.getAttribute('class') ?? '')) return img.remove()
      let url: URL | null = null
      try {
        url = new URL(img.getAttribute('src') ?? '', site)
      } catch {
        /* no usable src */
      }
      if (url && url.protocol === 'https:' && url.origin !== new URL(site).origin) {
        const a = doc.createElement('a')
        a.setAttribute('href', url.href)
        a.textContent = img.getAttribute('alt') || 'Image'
        return img.replaceWith(a)
      }
      const span = doc.createElement('span')
      span.className = 'img-ph'
      span.textContent = img.getAttribute('alt') || 'Image'
      img.replaceWith(span)
    })
  doc
    .querySelectorAll('script,style,iframe,object,embed,img:not(.cf-img):not(.cf-emoticon):not(.tk-img),form,input,button,link,meta')
    .forEach((n) => n.remove())
  doc.querySelectorAll('*').forEach((el) => {
    for (const a of [...el.attributes]) {
      if (
        a.name.startsWith('on') ||
        a.name === 'style' ||
        (a.name === 'class' && !['img-ph', 'cf-img', 'cf-emoticon', 'tk-img'].includes(el.className))
      )
        el.removeAttribute(a.name)
    }
    if (el.tagName === 'A') {
      const href = el.getAttribute('href') ?? ''
      const abs = href.startsWith('/') ? site + href : href
      if (/^https?:\/\//.test(abs)) {
        el.setAttribute('href', abs)
        el.setAttribute('target', '_blank')
        el.setAttribute('rel', 'noreferrer')
      } else el.removeAttribute('href')
    }
  })
  // A common ticket template: a paragraph that is only "WHO:", "WHAT:", "WHY:" … is a section label.
  doc.querySelectorAll('p').forEach((el) => {
    if (/^[A-ZÄÖÜ][A-ZÄÖÜ /&-]{1,30}:$/.test(el.textContent?.trim() ?? '')) el.className = 'eyebrow'
  })
  return doc.body.innerHTML
}

const rel = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
export function ago(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return rel.format(-Math.round(s / 60), 'minute')
  if (s < 86_400) return rel.format(-Math.round(s / 3600), 'hour')
  if (s < 86_400 * 30) return rel.format(-Math.round(s / 86_400), 'day')
  return dt.format(new Date(iso))
}

interface DetailProps {
  issue: Issue
  site: string
  columns: Column[]
  pending: Set<string>
  /** Explicitly picked (vs. the automatic focus ticket). */
  pinned?: boolean
  subtasks: Issue[]
  /** Shown for a sub-task: its parent, when that parent is on my board (else it opens in Jira). */
  parentOnBoard: Issue | null
  /** Whether a key is on my board (then links to it select it here instead of opening Jira). */
  knows: (key: string) => boolean
  unread: Record<string, Activity[]>
  /** Activity that was unread when I opened this ticket. */
  recent: Activity[] | null
  /** LARP sessions for this ticket. */
  agents: AgentSession[]
  onCreateSubtask: (parentKey: string, summary: string) => Promise<boolean>
  onClose?: () => void
  onSelect: (key: string) => void
  onMove: (key: string, columnIndex: number) => void
}

export function IssueDetail(p: DetailProps) {
  const tracker: Pick<TrackerInfo, 'id' | 'kind' | 'name' | 'issueUrl' | 'capabilities'> = useTracker()?.tracker ?? {
    id: '',
    kind: '',
    name: 'Jira',
    issueUrl: '',
    capabilities: { confluence: false }
  }
  // QUEST has no story points and no epics: those rows would only ever show a dash.
  const sn = tracker.kind === 'quest'
  const icons = useContext(IconContext)
  const {
    issue,
    site,
    columns,
    pinned,
    subtasks,
    knows,
    unread,
    recent,
    onCreateSubtask,
    onClose,
    onSelect,
    onMove
  } = p
  const attachments = useAttachments(tracker.id, issue.key, !!tracker.capabilities.attachments, issue.updated)
  /** Ticket links in Jira HTML: open known tickets here; pictures and files of the ticket stay in the app. */
  const onLinkClick = (e: React.MouseEvent): void => {
    if (attachmentClick(e, { tracker: tracker.id, issueKey: issue.key, site, attachments, inline: inlineIds(html) })) return
    const a = (e.target as Element).closest('a')
    const key = keyInHref(a?.getAttribute('href'), [tracker.issueUrl])
    if (key && knows(key)) {
      e.preventDefault()
      onSelect(key)
    }
  }
  const pending = p.pending.has(issue.key)
  const cover = issue.cover ? icons[issue.cover] : undefined
  const html = useMemo(
    () => (issue.descriptionHtml ? sanitize(issue.descriptionHtml, site) : null),
    [issue.descriptionHtml, site]
  )
  const current = columns.findIndex((c) => c.statusIds.includes(issue.statusId))
  const description = useRef<HTMLDivElement>(null)
  usePictures(description, tracker.id, issue.key, html)
  const [coverUpscaled, setCoverUpscaled] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const [compact, setCompact] = useState(false)
  useEffect(() => {
    const root = scroller.current
    const el = title.current
    if (!root || !el) return
    const io = new IntersectionObserver(([e]) => setCompact(!e.isIntersecting), { root, threshold: 0 })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        {issue.subtask && issue.parent && (
          <>
            <Hint label={issue.parent.summary}>
            <button
              onClick={() => onSelect(issue.parent!.key)}
              className="flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-[12px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg"
            >
              <span className="font-mono font-medium">{issue.parent.key}</span>
              <span className="max-w-[180px] truncate">{issue.parent.summary}</span>
            </button>
            </Hint>
            <ChevronRight size={13} className="shrink-0 text-fg-3/60" />
          </>
        )}
        <TypeIcon type={issue.type} url={issue.typeIcon} size={16} />
        <span className="font-mono text-[12px] font-medium text-fg-2">{issue.key}</span>
        <div className="relative min-w-0 flex-1 self-stretch">
          <AnimatePresence initial={false} mode="popLayout">
            {compact ? (
              <motion.span
                key="title"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 flex items-center truncate text-[13px] font-semibold text-fg"
              >
                <span className="truncate">{issue.summary}</span>
              </motion.span>
            ) : (
              <motion.span
                key="meta"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 flex items-center gap-2 truncate"
              >
                {!issue.subtask && <span className="text-[12px] text-fg-3">· {issue.type}</span>}
                {!issue.inSprint && (
                  <span className="rounded-[5px] bg-[var(--border)] px-1.5 text-[10.5px] leading-[17px] font-medium text-fg-3">
                    Backlog, not in sprint
                  </span>
                )}
                {pinned === false && (
                  <Hint label="This pane shows the first ticket in progress until you pick one" side="bottom">
                    <span className="truncate text-[11.5px] text-fg-3/70">· Focus: first ticket in progress</span>
                  </Hint>
                )}
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <SessionButton issue={issue} agents={p.agents} />
        <button
          onClick={() => window.board.browser(tracker.id, issue.key)}
          className="flex h-7 shrink-0 items-center gap-1 rounded-lg border border-line px-2.5 text-[12px] font-medium text-fg-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-fg"
        >
          Open in {toolName(tracker)} <ArrowUpRight size={13} />
        </button>
        {onClose && (
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid size-7 place-items-center rounded-md text-fg-3 transition-colors outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            <X size={15} />
          </button>
        )}
      </div>

      <div ref={scroller} className="flex-1 overflow-y-auto px-6 pt-6 pb-10">
        {cover && (
          <button
            onClick={() =>
              openTicketPictures({ tracker: tracker.id, issueKey: issue.key, attachments, inline: inlineIds(html), start: null, coverSrc: cover })
            }
            aria-label="Open the cover image"
            className="mb-5 block max-w-[72ch] cursor-zoom-in overflow-hidden rounded-xl border border-line transition-colors hover:border-line-strong focus-visible:border-[var(--ring)] focus-visible:outline-none"
          >
            <img
              src={cover}
              alt=""
              draggable={false}
              onLoad={(e) => setCoverUpscaled(e.currentTarget.naturalHeight < e.currentTarget.clientHeight)}
              className="block max-h-[220px] min-h-[96px] max-w-full object-cover"
              // A small pixel-art cover grows to the minimum height; smoothing would blur it.
              style={{ imageRendering: coverUpscaled ? 'pixelated' : 'auto' }}
            />
          </button>
        )}
        <h2
          ref={title}
          className="max-w-[72ch] text-[22px] leading-[1.3] font-semibold tracking-[-0.025em] text-balance text-fg select-text"
        >
          {issue.summary}
        </h2>

        <div className="mt-5 flex flex-wrap gap-1">
          {columns.map((c, i) => {
            const look = statusLook(c.name, c.category)
            const active = i === current
            return (
              <Hint key={c.name} label="Shortcut" keys={[String(i + 1)]}>
              <button
                disabled={active || pending}
                onClick={() => onMove(issue.key, i)}
                className={[
                  'relative flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors',
                  active ? 'text-fg' : 'text-fg-3 hover:bg-surface-2 hover:text-fg-2 disabled:opacity-50'
                ].join(' ')}
              >
                {active && (
                  <motion.span
                    layoutId={`status-pill-${issue.key}`}
                    className="absolute inset-0 rounded-lg border border-line-strong bg-surface-2"
                    transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                  />
                )}
                <span className="relative">
                  <StatusIcon look={look} size={13} />
                </span>
                <span className="relative">{c.name}</span>
              </button>
              </Hint>
            )
          })}
        </div>

        <dl className="mt-6 grid max-w-[640px] grid-cols-[120px_1fr] gap-y-3 text-[12.5px]">
          <dt className="text-fg-3">Priority</dt>
          <dd className="flex items-center gap-1.5 text-fg-2">
            <PriorityIcon priority={issue.priority} url={issue.priorityIcon} size={16} /> {issue.priority ?? '—'}
          </dd>
          <dt className="text-fg-3">Assignee</dt>
          <dd>
            <AssigneePicker issue={issue} />
          </dd>
          {!(sn && !issue.subtask) && (
            <>
          <dt className="text-fg-3">{issue.subtask ? 'Parent' : 'Epic'}</dt>
          <dd className="flex min-w-0 items-center gap-1.5 text-fg-2">
            {issue.parent ? (
              <button
                onClick={() =>
                  onSelect(issue.parent!.key)
                }
                className="flex min-w-0 items-center gap-1.5 hover:text-fg"
              >
                <span data-zen-grey className="size-2 shrink-0 rounded-full" style={{ background: epicColor(issue.parent.key) }} />
                <span className="truncate">{issue.parent.summary}</span>
                <span className="shrink-0 font-mono text-[11.5px] text-fg-3">{issue.parent.key}</span>
              </button>
            ) : (
              '—'
            )}
          </dd>
            </>
          )}
          {!sn && (
            <>
              <dt className="text-fg-3">Story Points</dt>
              <dd className="tabular-nums text-fg-2">{issue.points ?? '—'}</dd>
            </>
          )}
          {issue.labels.length > 0 && (
            <>
              <dt className="text-fg-3">Labels</dt>
              <dd className="flex flex-wrap gap-1">
                {issue.labels.map((l) => (
                  <span key={l} className="rounded-full border border-line px-2 text-[11.5px] text-fg-2">
                    {l}
                  </span>
                ))}
              </dd>
            </>
          )}
          <dt className="text-fg-3">Updated</dt>
          <dd className="text-fg-2">{dt.format(new Date(issue.updated))}</dd>
        </dl>

        <AnimatePresence initial={false}>
          {recent && recent.length > 0 && (
            <motion.section
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="max-w-[72ch] overflow-hidden"
            >
              <div className="mt-7 rounded-xl border border-[color-mix(in_oklab,var(--accent)_30%,transparent)] bg-brand-soft px-4 py-3">
                <div className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold tracking-[0.06em] text-brand uppercase">
                  <span className="size-1.5 rounded-full bg-brand" />
                  Since you last looked
                </div>
                <ul className="space-y-1">
                  {recent.slice(-6).map((e, i) => (
                    <li key={i} className="flex gap-2 text-[12.5px] leading-[1.5]">
                      <span className="shrink-0 font-medium text-fg">{e.who}</span>
                      <span className="min-w-0 flex-1 text-fg-2">
                        {e.key !== issue.key && <span className="font-mono text-fg-3">{e.key} </span>}
                        <span className="line-clamp-2">{describeActivity(e)}</span>
                      </span>
                      <span className="shrink-0 text-fg-3">{ago(e.at)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        {(subtasks.length > 0 || !issue.subtask) && (
          <SubtaskList
            subtasks={subtasks}
            columns={columns}
            pending={p.pending}
            unread={unread}
            parentKey={issue.key}
            onCreate={onCreateSubtask}
            onSelect={onSelect}
            onMove={onMove}
          />
        )}

        {tracker.capabilities.checklists && issue.checklist && (
          <Checklists tracker={tracker.id} issueKey={issue.key} version={`${issue.updated}:${issue.checklist.done}`} />
        )}

        <div className="my-7 h-px max-w-[72ch] bg-[var(--border)]" />

        {html ? (
          <div ref={description} className="prose-jira max-w-[72ch]" onClick={onLinkClick} dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <p className="text-[13px] text-fg-3 italic">No description.</p>
        )}

        <Attachments tracker={tracker.id} issueKey={issue.key} attachments={attachments} inline={inlineIds(html)} coverSrc={cover} />

        <Comments issueKey={issue.key} updated={issue.updated} site={site} onLinkClick={onLinkClick} />
      </div>
    </>
  )
}

/** The ticket's checklists, ticked here like in the tracker. `version` changes when the board saw the ticket change. */
function Checklists({ tracker, issueKey, version }: { tracker: string; issueKey: string; version: string }) {
  const [lists, setLists] = useState<Checklist[] | null>(null)
  useEffect(() => {
    let alive = true
    window.board.checklists(tracker, issueKey).then(
      (l) => alive && setLists(l),
      () => alive && setLists([])
    )
    return () => {
      alive = false
    }
  }, [tracker, issueKey, version])
  const tick = async (itemId: string, done: boolean): Promise<void> => {
    const before = lists
    setLists((ls) => ls?.map((l) => ({ ...l, items: l.items.map((i) => (i.id === itemId ? { ...i, done } : i)) })) ?? ls)
    try {
      setLists(await window.board.checkItem(tracker, issueKey, itemId, done))
    } catch (e) {
      setLists(before)
      toast.error('Checklist not changed', { description: cleanErr(e as Error) })
    }
  }
  if (!lists?.length) return null
  return (
    <>
      {lists.map((l) => {
        const done = l.items.filter((i) => i.done).length
        return (
          <section key={l.id} className="mt-7 max-w-[72ch]">
            <div className="mb-2 flex items-center gap-2.5">
              <ListChecks size={14} className="text-fg-3" />
              <h3 className="text-[13px] font-semibold text-fg">{l.name}</h3>
              {l.items.length > 0 && (
                <span className="flex items-center gap-1.5 text-[12px] font-medium tabular-nums text-fg-3">
                  <ProgressPie done={done} total={l.items.length} size={13} />
                  <NumberFlow value={done} suffix={`/${l.items.length}`} />
                </span>
              )}
            </div>
            <ul className="overflow-hidden rounded-xl border border-line">
              {l.items.map((i) => (
                <li key={i.id} className="border-b border-line last:border-b-0">
                  <label className="flex min-h-10 cursor-pointer items-center gap-2.5 px-2.5 py-2 transition-colors hover:bg-surface-2">
                    <span
                      className={[
                        'grid size-4 shrink-0 place-items-center rounded-[5px] border transition-colors',
                        i.done ? 'border-[var(--ok)] bg-[var(--ok)] text-white' : 'border-line-strong'
                      ].join(' ')}
                    >
                      {i.done && <Check size={11} strokeWidth={3} />}
                    </span>
                    <input type="checkbox" checked={i.done} onChange={(e) => void tick(i.id, e.target.checked)} className="sr-only" />
                    <span className={['text-[13px] leading-[1.45]', i.done ? 'text-fg-3 line-through' : 'text-fg'].join(' ')}>{i.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </>
  )
}

const commentCache = new Map<string, Comment[]>()

function Comments({
  issueKey,
  updated,
  site,
  onLinkClick
}: {
  issueKey: string
  /** The ticket changed (a live tracker saw a new comment): load the comments again. */
  updated: string
  site: string
  onLinkClick: (e: React.MouseEvent) => void
}) {
  const tracker = useTrackerId()
  const [list, setList] = useState<Comment[] | null>(commentCache.get(issueKey) ?? null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    setError(null)
    window.board
      .comments(tracker, issueKey)
      .then((c) => {
        commentCache.set(issueKey, c)
        if (alive) setList(c)
      })
      .catch(
        (e: Error) => alive && setError(e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, ''))
      )
    return () => {
      alive = false
    }
  }, [tracker, issueKey, updated])
  const rendered = useMemo(() => list?.map((c) => ({ ...c, html: sanitize(c.html, site) })), [list, site])
  const thread = useRef<HTMLOListElement>(null)
  usePictures(thread, tracker, issueKey, useMemo(() => rendered?.map((c) => c.html).join('\n'), [rendered]))
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const send = async (): Promise<void> => {
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    try {
      const c = await window.board.addComment(tracker, issueKey, text)
      const next = [c, ...(commentCache.get(issueKey) ?? list ?? [])]
      commentCache.set(issueKey, next)
      setList(next)
      setDraft('')
      toast.success(`Comment on ${issueKey} saved`)
    } catch (e) {
      toast.error('Comment not saved', {
        description: (e as Error).message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '')
      })
    } finally {
      setSending(false)
    }
  }

  return (
    <section className="mt-9 max-w-[72ch]">
      <div className="mb-3 flex items-center gap-2.5">
        <h3 className="text-[13px] font-semibold text-fg">Comments</h3>
        {rendered && rendered.length > 0 && (
          <span className="text-[12px] font-medium tabular-nums text-fg-3">{rendered.length}</span>
        )}
      </div>
      <div className="mb-5 rounded-xl border border-line bg-surface-2/50 transition-colors focus-within:border-[var(--ring)]">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              void send()
            } else if (e.key === 'Escape') e.currentTarget.blur()
          }}
          placeholder="Write a comment …"
          rows={1}
          disabled={sending}
          className="field-sizing-content block max-h-60 min-h-[42px] w-full resize-none bg-transparent px-3.5 py-2.5 text-[13px] leading-[1.5] text-fg outline-none placeholder:text-fg-3 select-text"
        />
        <AnimatePresence initial={false}>
          {draft.trim() && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="flex items-center gap-2 px-2.5 pb-2">
                <span className="text-[11px] text-fg-3">
                  `code`, **bold**, - lists and links work · Ctrl+Enter sends
                </span>
                <button
                  onClick={() => void send()}
                  disabled={sending}
                  className="ml-auto h-7 rounded-lg bg-brand px-3 text-[12px] font-medium text-on-brand transition-opacity disabled:opacity-50"
                >
                  {sending ? 'Saving …' : 'Comment'}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {error ? (
        <p className="text-[12.5px] text-fg-3">Comments not loaded: {error}</p>
      ) : !rendered ? (
        <div className="space-y-4">
          {[0, 1].map((i) => (
            <div key={i} className="flex gap-3">
              <div className="skeleton size-7 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2 pt-1">
                <div className="skeleton h-3 w-32 rounded" />
                <div className="skeleton h-3 w-4/5 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : rendered.length === 0 ? (
        <p className="text-[12.5px] text-fg-3">No comments yet.</p>
      ) : (
        <ol
          ref={thread}
          className={[
            'relative space-y-5',
            rendered.length > 1
              ? 'before:absolute before:top-3 before:bottom-3 before:left-[13px] before:w-px before:bg-[var(--border)]'
              : ''
          ].join(' ')}
        >
          {rendered.map((c, i) => (
            <motion.li
              key={c.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1], delay: Math.min(i, 6) * 0.04 }}
              className="relative flex gap-3"
            >
              <span className="relative rounded-full ring-4 ring-[var(--surface)]">
                {c.avatar ? (
                  <img src={c.avatar} alt="" className="size-7 rounded-full" draggable={false} />
                ) : (
                  <UserAvatar name={c.author} size={28} />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2 text-[12px]">
                  <span className="font-semibold text-fg">{c.mine ? 'Me' : c.author}</span>
                  <Hint label={dt.format(new Date(c.created))}>
                  <span className="text-fg-3">
                    {ago(c.created)}
                  </span>
                  </Hint>
                </div>
                <div
                  className="prose-jira prose-comment mt-1"
                  onClick={onLinkClick}
                  dangerouslySetInnerHTML={{ __html: c.html }}
                />
              </div>
            </motion.li>
          ))}
        </ol>
      )}
    </section>
  )
}

function SubtaskList({
  subtasks,
  columns,
  pending,
  unread,
  parentKey,
  onCreate,
  onSelect,
  onMove
}: {
  subtasks: Issue[]
  columns: Column[]
  pending: Set<string>
  unread: Record<string, Activity[]>
  parentKey: string
  onCreate: (parentKey: string, summary: string) => Promise<boolean>
  onSelect: (key: string) => void
  onMove: (key: string, columnIndex: number) => void
}) {
  const done = subtasks.filter((i) => i.statusCategory === 'done').length
  const [hideDone, setHideDone] = useState(false)
  const shown = hideDone ? subtasks.filter((i) => i.statusCategory !== 'done') : subtasks
  return (
    <section className="mt-7 max-w-[72ch]">
      <div className="mb-2 flex items-center gap-2.5">
        <h3 className="text-[13px] font-semibold text-fg">Subtasks</h3>
        {subtasks.length > 0 && (
          <span className="flex items-center gap-1.5 text-[12px] font-medium tabular-nums text-fg-3">
            <ProgressPie done={done} total={subtasks.length} size={13} />
            <NumberFlow value={done} suffix={`/${subtasks.length}`} />
          </span>
        )}
        {done > 0 && done < subtasks.length && (
          <button
            onClick={() => setHideDone((h) => !h)}
            className="ml-auto rounded-md px-1.5 py-0.5 text-[11.5px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg-2"
          >
            {hideDone ? `Show done (${done})` : 'Hide done'}
          </button>
        )}
      </div>
      <ul className="overflow-hidden rounded-xl border border-line">
        <AnimatePresence initial={false}>
          {shown.map((t) => {
            const look = statusLook(t.statusName, t.statusCategory)
            const isDone = t.statusCategory === 'done'
            const cur = columns.findIndex((c) => c.statusIds.includes(t.statusId))
            const busy = pending.has(t.key)
            return (
              <motion.li
                key={t.key}
                layout="position"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="border-b border-line last:border-b-0"
              >
                <div
                  role="button"
                  tabIndex={0}
                  data-ticket={t.key}
                  onClick={() => onSelect(t.key)}
                  onKeyDown={(e) => e.key === 'Enter' && onSelect(t.key)}
                  className="group relative flex h-10 cursor-pointer items-center gap-2.5 px-2.5 outline-none transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
                >
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        onClick={(e) => e.stopPropagation()}
                        disabled={busy}
                        aria-label={`Status of ${t.key}: ${t.statusName}`}
                        className="grid size-6 shrink-0 place-items-center rounded-md transition-colors hover:bg-[var(--border)] disabled:opacity-50"
                      >
                        <motion.span
                          key={t.statusId}
                          initial={{ scale: 0.4, rotate: -40 }}
                          animate={{ scale: 1, rotate: 0 }}
                          transition={{ type: 'spring', stiffness: 520, damping: 22 }}
                          className="inline-flex"
                        >
                          <StatusIcon look={look} size={15} />
                        </motion.span>
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-44" onClick={(e) => e.stopPropagation()}>
                      {columns.map((c, i) => (
                        <DropdownMenuItem key={c.name} disabled={i === cur} onSelect={() => onMove(t.key, i)}>
                          <StatusIcon look={statusLook(c.name, c.category)} size={14} />
                          {c.name}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <span className="shrink-0 font-mono text-[11.5px] text-fg-3">{t.key}</span>
                  <span
                    className={[
                      'min-w-0 flex-1 truncate text-[13px] transition-colors',
                      isDone ? 'text-fg-3 line-through decoration-fg-3/50' : 'text-fg'
                    ].join(' ')}
                  >
                    {t.summary}
                  </span>
                  {busy && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-brand" />}
                  {!busy && unread[t.key] && (
                    <Hint label="New since you last looked">
                    <span className="size-2 shrink-0 rounded-full bg-brand" />
                    </Hint>
                  )}
                  {t.assignee ? (
                    <UserAvatar name={t.mine ? `${t.assignee} (ich)` : t.assignee} url={t.avatar} size={20} />
                  ) : (
                    <Hint label="Unassigned">
                    <span
                      className="size-5 shrink-0 rounded-full border border-dashed border-line-strong"
                    />
                    </Hint>
                  )}
                </div>
              </motion.li>
            )
          })}
        </AnimatePresence>
        <li>
          <AddSubtask parentKey={parentKey} onCreate={onCreate} />
        </li>
      </ul>
    </section>
  )
}

function AddSubtask({
  parentKey,
  onCreate
}: {
  parentKey: string
  onCreate: (parentKey: string, summary: string) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (): Promise<void> => {
    if (!text.trim() || busy) return
    setBusy(true)
    const ok = await onCreate(parentKey, text.trim())
    setBusy(false)
    if (ok) setText('') // stay open: several sub-tasks in a row
  }
  if (!open)
    return (
      <button
        onClick={() => setOpen(true)}
        className="flex h-10 w-full items-center gap-2.5 px-2.5 text-[12.5px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg-2"
      >
        <span className="grid size-6 place-items-center">
          <Plus size={15} />
        </span>
        Add sub-task
      </button>
    )
  return (
    <div className="flex h-10 items-center gap-2.5 px-2.5">
      <span className="grid size-6 shrink-0 place-items-center text-fg-3">
        {busy ? <span className="size-1.5 animate-pulse rounded-full bg-brand" /> : <Plus size={15} />}
      </span>
      <input
        autoFocus
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void submit()
          else if (e.key === 'Escape') {
            setOpen(false)
            setText('')
          }
        }}
        onBlur={() => !text.trim() && setOpen(false)}
        placeholder="Sub-task title · Enter creates, Esc cancels"
        className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-fg-3 select-text"
      />
    </div>
  )
}

function Crossfade({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.div
        key={id}
        className="flex min-h-0 flex-1 flex-col"
        initial={{ opacity: 0, y: 8, filter: 'blur(3px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        exit={{ opacity: 0, transition: { duration: 0.08 } }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  )
}

interface PaneProps {
  focus: Issue | null
  pinned: boolean
  site: string
  columns: Column[]
  pending: Set<string>
  subtasks: Issue[]
  parentOnBoard: Issue | null
  knows: (key: string) => boolean
  unread: Record<string, Activity[]>
  recent: Activity[] | null
  agents: AgentSession[]
  onCreateSubtask: (parentKey: string, summary: string) => Promise<boolean>
  onUnpin: () => void
  onSelect: (key: string) => void
  onMove: (key: string, columnIndex: number) => void
}

/** The focus ticket: picked on the board, or the first one in progress. */
export function FocusPane(p: PaneProps) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1], delay: 0.08 }}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]"
    >
      {p.focus ? (
        <Crossfade id={p.focus.key}>
          <IssueDetail
            issue={p.focus}
            site={p.site}
            columns={p.columns}
            pending={p.pending}
            pinned={p.pinned}
            subtasks={p.subtasks}
            parentOnBoard={p.parentOnBoard}
            knows={p.knows}
            unread={p.unread}
            recent={p.recent}
            onCreateSubtask={p.onCreateSubtask}
            agents={p.agents}
            onClose={p.pinned ? p.onUnpin : undefined}
            onSelect={p.onSelect}
            onMove={p.onMove}
          />
        </Crossfade>
      ) : (
        <div className="grid flex-1 place-items-center text-[13px] text-fg-3">No ticket selected</div>
      )}
    </motion.section>
  )
}

/**
 * A new session for this ticket: the New session dialog with the ticket linked and its folder preselected.
 * A session already running for it opens from the badge next to the button.
 */
function SessionButton({ issue, agents }: { issue: Issue; agents: AgentSession[] }) {
  const { newSession } = useBoards()
  const epic = issue.subtask ? null : (issue.parent?.key ?? null)
  return (
    <>
      {agents.length > 0 && (
        <AgentBadge session={agents[0]} count={agents.length} size={13} onOpen={() => void window.board.agentOpen(agents[0].id)} />
      )}
      <Hint label={`Start a session for ${issue.key}`}>
        <button
          data-new-session-for={issue.key}
          onClick={() => newSession(issue.key, epic)}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[12px] font-medium text-fg-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-fg"
        >
          <Sparkles size={13} data-zen-grey className="text-[#d97757]" />
          New session
        </button>
      </Hint>
    </>
  )
}

/** The assignee, and a click to change it: me, anybody assignable (search), or nobody. */
function AssigneePicker({ issue }: { issue: Issue }) {
  const b = useTracker()!
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [people, setPeople] = useState<Person[] | null>(null)
  useEffect(() => {
    if (!open) return
    let alive = true
    const t = setTimeout(() => void window.board.assignable(b.tracker.id, issue.key, q).then((p) => alive && setPeople(p)).catch(() => alive && setPeople([])), q ? 180 : 0)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [open, q, issue.key])
  const pick = (id: string | null, name: string | null): void => {
    setOpen(false)
    void b.assign(issue.key, id, name)
  }
  return (
    <Popover.Root
      open={open}
      onOpenChange={(o: boolean) => {
        setOpen(o)
        if (o) setQ('')
      }}
    >
      <Popover.Trigger
        className={[
          '-ml-1.5 flex items-center gap-2 rounded-lg px-1.5 py-0.5 transition-colors outline-none hover:bg-surface-2 data-[state=open]:bg-surface-2',
          issue.mine ? 'text-fg-2' : 'font-medium text-fg'
        ].join(' ')}
      >
        {issue.assignee && <UserAvatar name={issue.assignee} url={issue.avatar} size={20} />}
        {issue.mine ? 'Me' : (issue.assignee ?? 'Nobody')}
        <ChevronDown size={12} className="text-fg-3" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} className="ad-pop z-50 w-[260px] p-1.5 outline-none">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Assign to …"
            className="mb-1 h-8 w-full rounded-lg bg-surface-2 px-2.5 text-[12.5px] text-fg outline-none placeholder:text-fg-3"
          />
          {!issue.mine && !q && (
            <button onClick={() => pick('me', 'me')} className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[12.5px] font-medium text-fg hover:bg-surface-2">
              <UserRound size={14} className="text-fg-3" /> Assign to me
            </button>
          )}
          <div className="max-h-64 overflow-y-auto">
            {people === null ? (
              <div className="px-2.5 py-2 text-[12px] text-fg-3">Loading …</div>
            ) : (
              people
                .filter((p) => !(q === '' && p.me && !issue.mine))
                .map((p) => (
                  <button
                    key={p.accountId}
                    onClick={() => pick(p.accountId, p.name)}
                    className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[12.5px] text-fg hover:bg-surface-2"
                  >
                    <UserAvatar name={p.name} url={p.avatar} size={18} />
                    <span className="min-w-0 truncate">{p.name}</span>
                    {p.me && <span className="text-fg-3">(me)</span>}
                    {issue.assignee === p.name && <Check size={13} className="ml-auto text-fg-3" />}
                  </button>
                ))
            )}
          </div>
          {issue.assignee && (
            <>
              <div className="mx-1.5 my-1 h-px bg-[var(--border)]" />
              <button onClick={() => pick(null, null)} className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[12.5px] text-fg-2 hover:bg-surface-2">
                <UserX size={14} className="text-fg-3" /> Unassign
              </button>
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
