// What a session's own LARP tools show (shared/session-tools.mts): its progress line, its pending wakes, the results
// it handed over, the sessions it proposes, and the toasts that say what a tool changed, with an Undo where that is
// cheap. A session's open_view changes only its own side panel and never moves a pane or the focus.
import { AlarmClock, ExternalLink, FileText, Link2, Paperclip, Play, Sparkles, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Popover } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Session } from '../../../../shared/protocol'
import type { OpenView, Proposal, Result, WakeView } from '../../../../shared/session-tools.mts'
import type { SessionToolEventOf } from '../../../../shared/app'
import { getPref, usePref } from '@/lib/prefs'
import { closePage, openLink, ownPage } from '@/lib/browser'
import { getSide, openFile, setSide, type SideState } from '@/lib/sidepanel'
import { layoutTransition } from '@/lib/zen.mts'
import { Grow } from './Grow'
import { openImage } from './ImageViewer'

const nameOf = (s: Pick<Session, 'key' | 'name'>): string => s.key ?? s.name
const at = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const fileUrl = (p: string): string => `adfile://${encodeURI(p)}`
const drop = (id: string, what: 'results' | 'wakes' | 'proposals', item: string): void =>
  void window.larp.toolDrop(id, what, item).catch((e: Error) => toast.error('Not undone', { description: e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '') }))

// ---- Progress and wakes

/** The progress line in a few words: its text, and the fraction when the session gave one. */
export function progressText(s: Pick<Session, 'progress' | 'running'>): string | null {
  const p = s.running ? s.progress : null
  if (!p) return null
  return p.fraction != null ? `${Math.round(p.fraction * 100)}% ${p.text}` : p.text
}

/** The next wake, as the sidebar row shows it: a small clock and its time ("now" once it waits for a free turn). */
export function WakeMark({ wakes }: { wakes: WakeView[] | undefined }) {
  const next = [...(wakes ?? [])].sort((a, b) => (a.state === 'ready' ? -1 : b.state === 'ready' ? 1 : a.due.localeCompare(b.due)))[0]
  if (!next) return null
  return (
    <span data-wake-mark className="flex items-center gap-0.5 text-[10.5px] text-fg-3 tabular-nums">
      <AlarmClock size={11} aria-label="Wakes" />
      {next.state === 'ready' ? 'now' : next.watch ? 'watch' : at(next.due)}
      {(wakes?.length ?? 0) > 1 && <span>+{wakes!.length - 1}</span>}
    </span>
  )
}

// ---- The bar over a session's chat: progress, wakes, results

/**
 * A small strip at the top of the chat: the progress line with its bar, the wakes with what each waits for, and
 * the Results button. Nothing when the session has none of them.
 */
export function SessionBar({ s }: { s: Session }) {
  const progress = s.running ? s.progress : null
  const wakes = s.wakes ?? []
  const results = s.results ?? []
  const show = !!progress || wakes.length > 0 || results.length > 0
  const zen = usePref('zen')
  return (
    <AnimatePresence initial={false}>
      {show && (
        // In the flow above the chat, so it never covers a message; it opens to its height and closes again.
        <motion.div
          key="bar"
          data-session-bar
          initial={zen ? false : { opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={zen ? undefined : { opacity: 0, height: 0 }}
          transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
          className="shrink-0 overflow-hidden"
        >
          <div className="flex items-center justify-end gap-1.5 px-3 pt-2">
            {progress && (
              <span
                data-progress
                className="flex min-w-0 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11.5px] text-fg-2"
              >
                <span className="truncate">{progress.text}</span>
                {progress.fraction != null && (
                  <span className="relative h-1 w-12 shrink-0 overflow-hidden rounded-full bg-line">
                    <span data-usage-bar className="absolute inset-y-0 left-0 rounded-full bg-fg-3 transition-[width]" style={{ width: `${Math.round(progress.fraction * 100)}%` }} />
                  </span>
                )}
              </span>
            )}
            {wakes.length > 0 && <WakesChip s={s} wakes={wakes} />}
            {results.length > 0 && <ResultsChip s={s} results={results} />}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

const chip =
  'flex h-[26px] shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11.5px] text-fg-2 outline-none transition-colors hover:text-fg focus-visible:ring-1 focus-visible:ring-[var(--border-strong)] data-[state=open]:text-fg'
const panel =
  'ad-pop z-50 w-[340px] origin-(--radix-popover-content-transform-origin) p-1.5 outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 motion-app'

function WakesChip({ s, wakes }: { s: Session; wakes: WakeView[] }) {
  return (
    <Popover.Root>
      <Popover.Trigger className={chip} aria-label={`Wakes: ${wakes.length}`}>
        <WakeMark wakes={wakes} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className={panel}>
          <div className="px-2 pt-1 pb-1.5 text-[11px] font-medium text-fg-3">LARP will write to {nameOf(s)}</div>
          {wakes.map((w) => (
            <div key={w.id} className="group flex items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-2">
              <AlarmClock size={13} className="mt-0.5 shrink-0 text-fg-3" />
              <div className="min-w-0 flex-1 text-[12px]">
                <div className="text-fg">{w.state === 'ready' ? 'At its next free turn' : w.watch ? `When ${w.watch}` : `At ${at(w.due)}`}</div>
                <div className="truncate text-fg-3">{w.why}</div>
              </div>
              <button aria-label="Cancel this wake" onClick={() => drop(s.id, 'wakes', w.id)} className="rounded p-0.5 text-fg-3 opacity-0 transition-opacity group-hover:opacity-100 hover:text-fg focus-visible:opacity-100">
                <X size={12} />
              </button>
            </div>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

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
  const list = s.proposals ?? []
  return (
    <motion.div
      layout="position"
      transition={layoutTransition(zen)}
      initial={zen ? false : { opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={zen ? undefined : { opacity: 0, height: 0 }}
      data-proposals={s.id}
      className="overflow-hidden"
    >
      <AnimatePresence initial={false}>
        {list.map((p) => (
          <motion.div
            key={p.id}
            initial={zen ? false : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={zen ? undefined : { opacity: 0, height: 0 }}
            transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
            className="overflow-hidden"
          >
            <div data-proposal className="my-1 mr-1 ml-[25px] rounded-lg border border-line bg-surface-2/60 px-2.5 py-2">
              <div className="flex items-center gap-1.5 text-[10.5px] text-fg-3">
                <Sparkles size={11} />
                Proposed session
              </div>
              <div className="mt-0.5 text-[12px] font-medium text-fg">{p.title}</div>
              <div className="mt-0.5 line-clamp-2 text-[11.5px] text-fg-2">{p.brief}</div>
              <div className="mt-1.5 flex gap-1.5">
                <button
                  onClick={() => startProposal(s, p)}
                  className="flex h-6 items-center gap-1 rounded-md bg-fg px-2 text-[11.5px] font-medium text-[var(--bg)] transition-opacity hover:opacity-90"
                >
                  <Play size={11} />
                  Start
                </button>
                <button onClick={() => drop(s.id, 'proposals', p.id)} className="h-6 rounded-md px-2 text-[11.5px] text-fg-2 transition-colors hover:bg-surface hover:text-fg">
                  Dismiss
                </button>
              </div>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </motion.div>
  )
}

/** What New session opens with when a proposal's Start was clicked. */
export interface ProposalDraft {
  from: string
  id: string
  prompt: string
  dir: string
  name: string
  /** The project's id, as the daemon checked it. */
  project: string | null
}

function startProposal(s: Session, p: Proposal): void {
  const d: ProposalDraft = { from: s.id, id: p.id, prompt: p.brief, dir: p.dir, name: p.title, project: p.project }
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
  const seen = useRef(new Map<string, { wakes: Set<string>; results: Set<string>; proposals: Set<string> }>())
  const all = useRef(sessions)
  all.current = sessions
  useEffect(() => {
    for (const s of Object.values(sessions)) {
      const ids = { wakes: new Set((s.wakes ?? []).map((x) => x.id)), results: new Set((s.results ?? []).map((x) => x.id)), proposals: new Set((s.proposals ?? []).map((x) => x.id)) }
      const was = seen.current.get(s.id)
      seen.current.set(s.id, ids)
      if (!was) continue
      const name = nameOf(s)
      for (const w of s.wakes ?? [])
        if (!was.wakes.has(w.id) && w.state === 'pending')
          toast(`${name} set a wake`, {
            description: w.watch ? `When ${w.watch}` : `At ${at(w.due)}`,
            action: { label: 'Undo', onClick: () => drop(s.id, 'wakes', w.id) }
          })
      for (const r of s.results ?? [])
        if (!was.results.has(r.id)) toast(`${name} attached a result`, { description: r.title, action: { label: 'Undo', onClick: () => drop(s.id, 'results', r.id) } })
      for (const p of s.proposals ?? []) if (!was.proposals.has(p.id)) toast(`${name} proposes a session`, { description: p.title })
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
          toast(`${name} ${viewText(ev.view)}`, undo ? { action: { label: 'Undo', onClick: undo } } : undefined)
        })
      }),
    []
  )
  return null
}
