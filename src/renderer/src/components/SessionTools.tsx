// What a session's own LARP tools show (shared/session-tools.mts): the results it handed over, the sessions it
// proposes, and the toasts that say what a tool changed, with an Undo where that is cheap. A session's open_view
// changes only its own side panel and never moves a pane or the focus.
import { Archive, Check, Eye, ExternalLink, FileText, Layers, Link2, MessageSquare, Paperclip, Play, ScrollText, Send, Sparkles, X, Zap } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { Popover } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Session } from '../../../../shared/protocol'
import type { OpenView, Proposal, Result } from '../../../../shared/session-tools.mts'
import type { Question } from '../../../../shared/clarify.mts'
import type { SessionToolEventOf } from '../../../../shared/app'
import { showTab } from '@/lib/agents'
import { sessionNow } from '@/lib/helpers'
import { getProjects } from '@/lib/projects'
import { ACTION_TEXT, type ProposalAction } from '../../../../shared/manager.mts'
import { getPref, usePref } from '@/lib/prefs'
import { closePage, openLink, ownPage } from '@/lib/browser'
import { getSide, openFile, setSide, type SideState } from '@/lib/sidepanel'
import { layoutTransition } from '@/lib/zen.mts'
import { Grow } from './Grow'
import { FOLD, Reveal, still } from './Reveal'
import { openImage } from './ImageViewer'

const nameOf = (s: Pick<Session, 'key' | 'name'>): string => s.key ?? s.name
const fileUrl = (p: string): string => `adfile://${encodeURI(p)}`
const drop = (id: string, what: 'results' | 'proposals', item: string): void =>
  void window.larp.toolDrop(id, what, item).catch((e: Error) => toast.error('Not undone', { description: e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '') }))

// ---- The bar over a session's chat: results

/** A small strip at the top of the chat with the Results button. Nothing when the session has no results. */
export function SessionBar({ s }: { s: Session }) {
  const results = s.results ?? []
  const show = results.length > 0
  return (
    // In the flow above the chat, so it never covers a message.
    <Reveal show={show} data-session-bar="" className="shrink-0">
      <div className="flex items-center justify-end gap-1.5 px-3 pt-2">
        {results.length > 0 && <ResultsChip s={s} results={results} />}
      </div>
    </Reveal>
  )
}

const chip =
  'flex h-[26px] shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11.5px] text-fg-2 outline-none transition-colors hover:text-fg focus-visible:ring-1 focus-visible:ring-[var(--border-strong)] data-[state=open]:text-fg'
const panel =
  'ad-pop z-50 w-[340px] origin-(--radix-popover-content-transform-origin) p-1.5 outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 motion-app'

type Shown = Result & { gone?: boolean }

function ResultsChip({ s, results }: { s: Session; results: Result[] }) {
  const [open, setOpen] = useState(false)
  // Whether files are still there: asked each time the list opens; the session's own list shows until then.
  const [checked, setChecked] = useState<Shown[] | null>(null)
  useEffect(() => {
    if (!open) return setChecked(null)
    let alive = true
    void window.larp.toolResults(s.id).then((r) => alive && setChecked(r), () => {})
    return () => {
      alive = false
    }
  }, [open, s.id, results])
  const list: Shown[] = checked ?? results
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={chip} data-results-chip>
        <Paperclip size={12} />
        Results <span className="text-fg-3 tabular-nums">{results.length}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className={`${panel} max-h-[70vh] overflow-y-auto`}>
          <div className="px-2 pt-1 pb-1.5 text-[11px] font-medium text-fg-3">From {nameOf(s)}</div>
          <Grow>
            {[...list].reverse().map((r) => (
              <ResultRow key={r.id} s={s} r={r} all={list} close={() => setOpen(false)} />
            ))}
          </Grow>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function ResultRow({ s, r, all, close }: { s: Session; r: Shown; all: Shown[]; close: () => void }) {
  const images = all.filter((x) => x.media === 'image' && !x.gone).map((x) => fileUrl(x.path!))
  const Icon = r.kind === 'url' ? Link2 : r.kind === 'text' ? FileText : Paperclip
  const open = (): void => {
    if (r.gone) return
    if (r.kind === 'url') openLink(s.id, r.url)
    else if (r.media === 'image') openImage(images, images.indexOf(fileUrl(r.path!)))
    else if (r.kind === 'file' && r.media !== 'video') openFile(s.id, r.path!, null)
    if (r.media !== 'video' && r.kind !== 'text') close()
  }
  return (
    <div data-result={r.kind} className="group rounded-lg px-2 py-1.5 hover:bg-surface-2">
      <div className="flex items-center gap-2">
        <Icon size={13} className="shrink-0 text-fg-3" />
        <button onClick={open} disabled={r.gone || r.kind === 'text'} className="min-w-0 flex-1 truncate text-left text-[12px] text-fg enabled:hover:underline disabled:cursor-default">
          {r.title}
        </button>
        {r.gone && <span className="shrink-0 text-[11px] text-fg-3">gone</span>}
        {r.kind === 'url' && <ExternalLink size={11} className="shrink-0 text-fg-3" />}
        <button aria-label="Dismiss" onClick={() => drop(s.id, 'results', r.id)} className="rounded p-0.5 text-fg-3 opacity-0 transition-opacity group-hover:opacity-100 hover:text-fg focus-visible:opacity-100">
          <X size={12} />
        </button>
      </div>
      {r.kind === 'text' && <p className="mt-1 ml-[21px] text-[12px] whitespace-pre-wrap text-fg-2">{r.text}</p>}
      {r.kind === 'url' && <div className="mt-0.5 ml-[21px] truncate font-mono text-[10.5px] text-fg-3">{r.url}</div>}
      {r.media === 'image' && !r.gone && (
        <button onClick={open} className="mt-1.5 ml-[21px] block overflow-hidden rounded-md border border-line">
          <img src={fileUrl(r.path!)} alt="" className="block max-h-[140px] max-w-[280px] object-contain" />
        </button>
      )}
      {r.media === 'video' && !r.gone && <video src={fileUrl(r.path!)} controls preload="metadata" className="mt-1.5 ml-[21px] block max-h-[160px] max-w-[280px] rounded-md border border-line" />}
      {r.kind === 'file' && !r.media && !r.gone && <div className="mt-0.5 ml-[21px] truncate font-mono text-[10.5px] text-fg-3">{r.path}</div>}
    </div>
  )
}

// ---- Proposals: cards under the proposing session's row

/** The proposals of a session, under its sidebar row. Start opens New session with the brief; nothing starts by itself. */
export function ProposalCards({ s }: { s: Session }) {
  const zen = usePref('zen')
  // As Reveal: grow and fade; under reduced motion only the fade; in zen nothing moves unless I just acted.
  const flat = !!useReducedMotionConfig()
  const shut = flat ? { opacity: 0 } : { opacity: 0, height: 0 }
  const quiet = still()
  const list = s.proposals ?? []
  return (
    <motion.div
      layout="position"
      transition={layoutTransition(zen, { ...FOLD })}
      initial={quiet ? false : shut}
      animate={{ opacity: 1, height: 'auto' }}
      exit={quiet ? undefined : shut}
      data-proposals={s.id}
      className="overflow-hidden"
    >
      <AnimatePresence initial={false}>
        {list.map((p) => (
          <motion.div key={p.id} initial={quiet ? false : shut} animate={{ opacity: 1, height: 'auto' }} exit={quiet ? undefined : shut} transition={FOLD} className="overflow-hidden">
            <div data-proposal className="my-1 mr-1 ml-[25px] rounded-lg border border-line bg-surface-2/60 px-2.5 py-2">
              {(() => {
                const action: ProposalAction = p.action ?? 'start'
                const Head = HEAD_ICON[action]
                const Button = BUTTON_ICON[action]
                return (
                  <>
                    <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] whitespace-nowrap text-fg-3" data-proposal-action={action}>
                      <Head size={11} className="shrink-0" />
                      <span className="shrink-0">{ACTION_TEXT[action].head}</span>
                      {s.manager && <span className="min-w-0 truncate">· from {s.name}</span>}
                    </div>
                    <div className="mt-0.5 text-[12px] font-medium text-fg">
                      {p.key && (
                        <span data-proposal-ticket={p.key} className="mr-1.5 rounded bg-line px-1 py-px font-mono text-[10.5px] font-medium text-fg-2">
                          {p.key}
                        </span>
                      )}
                      {p.title}
                    </div>
                    {action === 'soul' ? (
                      <SoulDiff p={p} />
                    ) : p.questions?.length ? (
                      <HeldQuestions p={p} />
                    ) : action === 'group' ? (
                      <GroupPlanList p={p} />
                    ) : (
                      (p.text || p.brief) && <div className="mt-0.5 line-clamp-2 text-[11.5px] text-fg-2">{p.text || p.brief}</div>
                    )}
                    <div className="mt-1.5 flex gap-1.5">
                      <button
                        onClick={() => (action === 'start' ? startProposal(s, p) : runProposal(p))}
                        className="flex h-6 items-center gap-1 rounded-md bg-fg px-2 text-[11.5px] font-medium text-[var(--bg)] transition-opacity hover:opacity-90"
                      >
                        <Button size={11} />
                        {ACTION_TEXT[action].button}
                      </button>
                      <button onClick={() => drop(s.id, 'proposals', p.id)} className="h-6 rounded-md px-2 text-[11.5px] text-fg-2 transition-colors hover:bg-surface hover:text-fg">
                        Dismiss
                      </button>
                    </div>
                  </>
                )
              })()}
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </motion.div>
  )
}

/** A board start the manager held: why, and the questions New session will ask. */
function HeldQuestions({ p }: { p: Proposal }) {
  return (
    <div data-proposal-questions={p.questions!.length}>
      {p.why && <div className="mt-0.5 text-[11.5px] text-fg-2">{p.why.charAt(0).toUpperCase() + p.why.slice(1)}.</div>}
      <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-[11.5px] text-fg-2 marker:text-fg-3">
        {p.questions!.map((q, i) => (
          <li key={i}>{q.q}</li>
        ))}
      </ol>
    </div>
  )
}


const HEAD_ICON = { start: Sparkles, message: MessageSquare, archive: Archive, open: Eye, soul: ScrollText, automode: Zap, group: Layers }
const BUTTON_ICON = { start: Play, message: Send, archive: Archive, open: Eye, soul: Check, automode: Zap, group: Check }

/** A proposed grouping: why, then each group with the sessions that go in it, all of them, so Apply holds no surprise. */
function GroupPlanList({ p }: { p: Proposal }) {
  const project = getProjects().find((x) => x.id === p.project)
  const name = (id: string): string => {
    const s = sessionNow(id)
    return s ? (s.key && s.key !== s.name ? `${s.key} ${s.name}` : s.name) : 'a session that is gone'
  }
  return (
    <>
      {p.why && <div className="mt-0.5 text-[11.5px] text-fg-2">{p.why}</div>}
      <div data-group-plan="" className="mt-1.5 max-h-56 space-y-1 overflow-y-auto">
        {(p.groups ?? []).map((g) => {
          const fills = project?.groups?.some((x) => x.name.toLowerCase() === g.name.toLowerCase())
          return (
            <div key={g.name} data-plan-group={g.name} className="text-[11.5px] leading-[1.45]">
              <span className="font-medium text-fg">{g.name}</span>
              <span className="text-fg-3">
                {' '}
                · {fills ? 'adds ' : ''}
                {g.sessions.length}
              </span>
              <div className="text-fg-2">{g.sessions.map(name).join(', ')}</div>
            </div>
          )
        })}
      </div>
    </>
  )
}

/**
 * A proposed soul edit: why, then every line it takes out and puts in. All of it shows (scrolling when long), so the
 * user never applies text they did not see.
 */
function SoulDiff({ p }: { p: Proposal }) {
  const lines = (t: string | null | undefined): string[] => (t ? t.replace(/\n+$/, '').split('\n') : [])
  const out = lines(p.old)
  const put = lines(p.text)
  return (
    <>
      {p.why && <div className="mt-0.5 text-[11.5px] text-fg-2">{p.why}</div>}
      <div data-soul-diff className="mt-1.5 max-h-48 overflow-y-auto rounded-md border border-line bg-surface px-2 py-1 font-mono text-[11px] leading-[1.5] whitespace-pre-wrap [overflow-wrap:anywhere]">
        {!out.length && <div className="text-fg-3">added at the end</div>}
        {out.map((l, i) => (
          <div key={`o${i}`} data-diff="-" className="flex gap-1.5 text-[var(--bad-text)]">
            <span className="shrink-0 select-none">−</span>
            <span className="min-w-0">{l}</span>
          </div>
        ))}
        {put.map((l, i) => (
          <div key={`n${i}`} data-diff="+" className="flex gap-1.5 text-[var(--ok-text)]">
            <span className="shrink-0 select-none">+</span>
            <span className="min-w-0">{l}</span>
          </div>
        ))}
      </div>
    </>
  )
}

/** A manager's proposal other than start (shared/manager.mts): the daemon sends or archives; open shows the session here. */
function runProposal(p: Proposal): void {
  if (p.action === 'open' && p.target) showTab(p.target)
  void window.larp.proposalRun(p.id).then(
    () =>
      p.action === 'message'
        ? toast('Message sent', { description: p.title, duration: 4000 })
        : p.action === 'soul'
          ? toast('Soul updated', { description: 'The manager’s next turn has it.', duration: 4000 })
          : p.action === 'automode'
            ? toast('Switched to auto mode', { description: p.title, duration: 4000 })
            : null,
    (e: Error) => toast.error('Not done', { description: e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '') })
  )
}

/** The toast's words when a proposal comes. */
const PROPOSES: Record<ProposalAction, string> = { start: 'a session', message: 'a message', archive: 'archiving a session', open: 'a look at a session', soul: 'a soul edit', automode: 'auto mode for a session', group: 'topic groups' }

/** What New session opens with when a proposal's Start was clicked. */
export interface ProposalDraft {
  from: string
  id: string
  prompt: string
  dir: string
  name: string
  /** The project's id, as the daemon checked it. */
  project: string | null
  /** A board ticket: New session opens with it linked, in its own worktree. */
  key: string | null
  /** A board start the manager held: New session opens on these questions. */
  questions?: Question[]
}

function startProposal(s: Session, p: Proposal): void {
  const held = !!p.questions?.length
  const d: ProposalDraft = {
    from: s.id,
    id: p.id,
    prompt: p.brief,
    dir: p.dir,
    // A held ticket's card title says why it waits; the session is named after the ticket.
    name: held && p.key ? p.key : p.title,
    project: p.project,
    key: p.key ?? null,
    ...(held ? { questions: p.questions } : {})
  }
  dispatchEvent(new CustomEvent('larp:propose-start', { detail: d }))
}

/** App's side of Start: the draft New session opens with; `open` opens the dialog. Start there drops the proposal. */
export function useProposalDraft(open: () => void): { draft: ProposalDraft | null; clear: () => void; started: () => string | null } {
  const [draft, setDraft] = useState<ProposalDraft | null>(null)
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    const h = (e: Event): void => {
      setDraft((e as CustomEvent<ProposalDraft>).detail)
      openRef.current()
    }
    addEventListener('larp:propose-start', h)
    return () => removeEventListener('larp:propose-start', h)
  }, [])
  return {
    draft,
    clear: () => setDraft(null),
    /** After a start from the dialog: drops the proposal it came from; returns the project it named. */
    started: () => {
      if (!draft) return null
      void window.larp.toolDrop(draft.from, 'proposals', draft.id).catch(() => {})
      setDraft(null)
      return draft.project
    }
  }
}

// ---- Toasts and the views a session opens

/** How long a toast about a tool's change stays: as long as a project change's (lib/projects.ts), time for Undo. */
const CHANGE_MS = 8000

/** The pages each session's open_view opened, newest last: reload acts on the last one still open. */
const opened = new Map<string, string[]>()
const newPageId = (): string => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/**
 * Open a view in the session's side panel without showing it anywhere else: no `larp:side-show`, so no pane
 * switches tabs and the focus stays where it is. Returns how to take it back, or null when there was nothing to do.
 */
export async function applyView(session: string, v: OpenView): Promise<(() => void) | null> {
  const before: SideState = getSide(session)
  if (v.kind === 'reload') {
    const pages = getSide(session).browser.pages
    const id = [...(opened.get(session) ?? [])].reverse().find((p) => pages.some((x) => x.id === p))
    if (!id) return null
    window.pages.go(id, 'reload')
    return null
  }
  if (v.kind === 'url') {
    const same = before.browser.pages.find((p) => p.url === v.url)
    const id = same?.id ?? newPageId()
    ownPage(session, id)
    opened.set(session, [...(opened.get(session) ?? []).filter((x) => x !== id), id])
    setSide(session, (s) => ({
      open: true,
      tab: 'browser',
      browser: {
        pages: same ? s.browser.pages.map((p) => (p.id === id ? { ...p, go: Date.now() } : p)) : [...s.browser.pages, { id, url: v.url, title: '', go: Date.now() }],
        active: id
      }
    }))
    return () => {
      if (same) setSide(session, () => ({ open: before.open, tab: before.tab, browser: before.browser }))
      else {
        closePage(session, id)
        setSide(session, () => ({ open: before.open, tab: before.tab, tabs: before.tabs }))
      }
    }
  }
  if (v.kind === 'file')
    setSide(session, (s) => ({
      open: true,
      tab: 'files',
      tree: false,
      file: { path: v.path, line: v.line, end: null, at: Date.now() },
      recent: [v.path, ...s.recent.filter((p) => p !== v.path)].slice(0, 12)
    }))
  else {
    // A range is resolved now, as the range picker does; one that does not resolve shows the working copy.
    const got = v.range ? await window.files.resolve(session, { kind: 'text', text: v.range }, null).catch(() => null) : null
    const range = got && 'range' in got ? got.range : null
    setSide(session, () => ({ open: true, tab: 'changes', root: null, range, step: null }))
  }
  return () => setSide(session, () => ({ open: before.open, tab: before.tab, tabs: before.tabs, file: before.file, tree: before.tree, range: before.range }))
}

const viewText = (v: OpenView): string => {
  if (v.kind === 'url') {
    try {
      const u = new URL(v.url)
      return `opened ${u.host}${u.pathname === '/' ? '' : u.pathname} in its panel`
    } catch {
      return 'opened a page in its panel'
    }
  }
  if (v.kind === 'file') return `opened ${v.path.split('/').pop()} in its panel`
  if (v.kind === 'changes') return 'opened its changes in its panel'
  return 'reloaded its page'
}

/**
 * Mounted once in App: says what a session's tool changed, in a quiet toast that names the session (with Undo where
 * cheap), and does what open_view and notify ask. `sessions` is App's list: a session seen for the first time
 * (the app's start, a new session) brings no toasts for what it had already.
 */
export function SessionToolEffects({ sessions }: { sessions: Record<string, Session> }) {
  const seen = useRef(new Map<string, { results: Set<string>; proposals: Set<string> }>())
  const all = useRef(sessions)
  all.current = sessions
  useEffect(() => {
    for (const s of Object.values(sessions)) {
      const ids = { results: new Set((s.results ?? []).map((x) => x.id)), proposals: new Set((s.proposals ?? []).map((x) => x.id)) }
      const was = seen.current.get(s.id)
      seen.current.set(s.id, ids)
      if (!was) continue
      const name = nameOf(s)
      for (const r of s.results ?? [])
        if (!was.results.has(r.id)) toast(`${name} attached a result`, { duration: CHANGE_MS, description: r.title, action: { label: 'Undo', onClick: () => drop(s.id, 'results', r.id) } })
      for (const p of s.proposals ?? []) if (!was.proposals.has(p.id)) toast(`${name} proposes ${PROPOSES[p.action ?? 'start']}`, { duration: CHANGE_MS, description: p.title })
    }
    for (const id of seen.current.keys()) if (!(id in sessions)) seen.current.delete(id)
  }, [sessions])

  useEffect(
    () =>
      window.larp.onSessionTool((e: SessionToolEventOf) => {
        const s = all.current[e.session]
        const name = s ? nameOf(s) : 'A session'
        const ev = e.event
        if (ev.tool === 'notify') {
          // Zen: only what the session marked important.
          if (ev.level === 'info' && getPref('zen')) return
          if (ev.level === 'important') toast.warning(name, { description: ev.text, duration: 15_000 })
          else toast(name, { description: ev.text })
          return
        }
        void applyView(e.session, ev.view).then((undo) => {
          if (ev.view.kind === 'reload') return
          toast(`${name} ${viewText(ev.view)}`, { duration: CHANGE_MS, action: undo ? { label: 'Undo', onClick: undo } : undefined })
        })
      }),
    []
  )
  return null
}
