// The vault: a folder of Markdown notes and Excalidraw drawings (an Obsidian vault) as a tree, search over names
// and text, a note rendered with its wikilinks, properties and backlinks, a Markdown editor, and the drawing
// editor. Main reads and writes the files (src/main/vault.mts) and tells every view what changed on disk, so a note
// an agent writes shows at once. The editor and Excalidraw load on first use.
// It shows in two places: a session's side panel (the default export) and the Vault tab of a pane (VaultPane.tsx).
// Each view has its own note, folders and search; the file list and the change events are shared (lib/vault.ts).
import { ArrowLeft, ChevronRight, ChevronsDownUp, ExternalLink, FilePlus, FileText, Folder, FolderOpen, Image as ImageIcon, Maximize2, PenTool, Search, Shapes, X } from 'lucide-react'
import { motion } from 'motion/react'
import { lazy, memo, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import { toast } from 'sonner'
import type { Session } from '../../../../../shared/protocol'
import { VAULT } from '@/lib/layout'
import { type TreeEntry, type TreeRow, visibleRows } from '../../../../../shared/tree.mts'
import {
  findLinks,
  headingSlug,
  type LinkIndex,
  linkIndexOf,
  noteTitle,
  parseWikilink,
  type Prop,
  resolveLink,
  splitFrontmatter,
  type VaultBacklink,
  type VaultEntry,
  type VaultKind,
  vaultKind,
  type VaultList,
  type VaultSearch,
  WIKILINK
} from '../../../../../shared/vault.mts'
import { type SideState, setSide } from '@/lib/sidepanel'
import { onVaultChange, readVault, setVaultNote, useDark, useOpenFolders, useVaultList, type VaultNote, vaultPicture } from '@/lib/vault'
import { openSettings } from '@/settings/store'
import { ReaderButton } from './Reader'
import { Hint } from '@/components/ui/tooltip'
import type { SideCtx } from './SidePanel'
import { useTreeMotion } from './treeMotion'
import { useArrival } from '../Expand'
import { usePref } from '@/lib/prefs'
import { layoutTransition } from '@/lib/zen.mts'
import { FADE, MOVE, quiet } from '@/lib/viewmotion.mts'

const Editor = lazy(() => import('./VaultEditor'))
const Drawing = lazy(() => {
  // Excalidraw loads its fonts from here (copied by electron.vite.config.ts), never from its CDN.
  ;(window as { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH = new URL('./excalidraw/', location.href).href
  return import('./VaultDrawing')
})

/** Wide enough for the tree and the note side by side, as in Obsidian; narrower shows one at a time. */
const WIDE = 640
const ROW = 22
const INDENT = 12
const OVERSCAN = 20

/** The side panel's tab; SidePanel loads this module on first use. Its note lives in the session's SideState. */
export default function VaultTab({ s, state, ctx }: { s: Session; state: SideState; ctx: SideCtx }) {
  const setNote = useCallback((note: VaultNote | null) => setSide(s.id, () => ({ note })), [s.id])
  // The same note in the Vault tab, with room for the tree beside it.
  const toTab = useCallback((note: VaultNote) => (setVaultNote(VAULT, { ...note, at: Date.now() }), ctx.show(VAULT)), [ctx])
  return <VaultView view={s.id} note={state.note ?? null} setNote={setNote} toTab={toTab} />
}

export interface VaultViewProps {
  /** Whose folders and note these are: a session id, or VAULT for the Vault tab. */
  view: string
  note: VaultNote | null
  setNote: (note: VaultNote | null) => void
  /** Opens the note in the Vault tab; null in the Vault tab itself. */
  toTab?: ((note: VaultNote) => void) | null
  /** From this width on the tree shows beside the note. */
  wideAt?: number
}

/** Whether a vault view was drawn yet. The first one waits for this module to load, so it fades in. */
let drawn = false

/**
 * A note switch: the note shown before stays (inert, under the new one) until the new one has its text, and the
 * new one fades in over it. `ready` is the last note whose text came.
 */
type Shown = { now: VaultNote | null; before: VaultNote | null }

/** One view of the vault: search and new-file buttons on top, the tree beside the note when there is room. */
export function VaultView({ view, note, setNote, toTab = null, wideAt = WIDE }: VaultViewProps) {
  const { list, error, reload } = useVaultList()
  const [first] = useState(() => !drawn)
  useEffect(() => void (drawn = true), [])
  const zen = usePref('zen')
  const [ready, setReady] = useState<string | null>(null)
  const [shown, setShown] = useState<Shown>({ now: note, before: null })
  if ((note?.path ?? null) !== (shown.now?.path ?? null))
    setShown({ now: note, before: !note || !shown.now ? null : ready === shown.now.path ? shown.now : shown.before })
  const before = shown.before && note && shown.before.path !== note.path ? shown.before : null
  // A note that does not say it is ready (a picture that does not load) shows anyway after a moment.
  useEffect(() => {
    if (!note || ready === note.path) return
    const t = setTimeout(() => setReady(note.path), 800)
    return () => clearTimeout(t)
  }, [note, ready])
  const index = list ? linkIndexOf(list) : null
  const [query, setQuery] = useState('')
  const [making, setMaking] = useState<'note' | 'drawing' | null>(null)
  const [folder, setFolder] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(true)
  useEffect(() => {
    const el = box.current
    if (!el) return
    // A hidden view (a tab kept mounted behind another) measures 0: it keeps the layout it had.
    const ro = new ResizeObserver(() => el.clientWidth > 0 && setWide(el.clientWidth >= wideAt))
    ro.observe(el)
    return () => ro.disconnect()
  }, [wideAt])

  const open = useCallback(
    (path: string, heading: string | null = null, edit = false) => {
      setNote({ path, heading, at: Date.now(), ...(edit ? { edit: true } : {}) })
      setFolder(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
    },
    [setNote]
  )
  const close = (): void => setNote(null)
  // New files go into the open note's folder, else the folder last opened in the tree.
  const where = note ? (note.path.includes('/') ? note.path.slice(0, note.path.lastIndexOf('/')) : '') : folder

  const showList = wide || !note || !!query
  return (
    <div ref={box} data-vault={view === VAULT ? 'tab' : 'side'} className={['flex h-full min-h-0 flex-col', first ? 'fade-in' : ''].join(' ')}>
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line pr-1.5 pl-3">
        <Search size={12} className="shrink-0 text-fg-3" />
        <input
          data-vault-search
          value={query}
          spellCheck={false}
          placeholder="Search notes"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && query && (e.preventDefault(), setQuery(''))}
          className="h-7 min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none placeholder:text-fg-3"
        />
        {query && (
          <ReaderButton label="Clear search" onClick={() => setQuery('')}>
            <X size={12} />
          </ReaderButton>
        )}
        <ReaderButton label="New note" onClick={() => setMaking('note')} on={making === 'note'}>
          <FilePlus size={12} />
        </ReaderButton>
        <ReaderButton label="New drawing" hint onClick={() => setMaking('drawing')} on={making === 'drawing'}>
          <PenTool size={12} />
        </ReaderButton>
      </div>
      {making && (
        <NewFile
          kind={making}
          dir={where}
          onDone={(path) => {
            setMaking(null)
            if (path) {
              setQuery('')
              open(path, null, vaultKind(path) === 'note')
            }
          }}
        />
      )}
      {error ? (
        <Empty>
          <p>{error}</p>
          <div className="mt-3 flex justify-center gap-2">
            <SmallButton onClick={reload}>Try again</SmallButton>
            <SmallButton onClick={() => openSettings('vault')}>Settings</SmallButton>
          </div>
        </Empty>
      ) : (
        <div className="flex min-h-0 flex-1">
          {showList && (
            <div data-vault-list className={['flex min-h-0 flex-col', wide ? 'w-[240px] shrink-0 border-r border-line' : 'min-w-0 flex-1'].join(' ')}>
              {query ? (
                <SearchResults
                  q={query.trim()}
                  onOpen={(p) => {
                    if (!wide) setQuery('')
                    open(p)
                  }}
                />
              ) : (
                <Tree view={view} list={list} current={note?.path ?? null} onOpen={(p) => open(p)} onFolder={setFolder} />
              )}
            </div>
          )}
          {(wide || (note && !query)) && (
            <div data-vault-main className="relative min-w-0 flex-1">
              {note ? (
                // One list, keyed by path, so the note shown before keeps its pane (and its unsaved text) while it
                // stays under the new one.
                (before ? [before, note] : [note]).map((n) => {
                  const on = n === note
                  return (
                    <motion.div
                      key={n.path}
                      inert={!on}
                      className="absolute inset-0 bg-surface"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: !on || ready === n.path ? 1 : 0 }}
                      transition={quiet(zen) ? { duration: 0 } : FADE}
                      onAnimationComplete={() => on && ready === n.path && setShown((x) => (x.before ? { ...x, before: null } : x))}
                    >
                      <FilePane
                        path={n.path}
                        heading={n.heading ?? null}
                        at={n.at}
                        edit={!!n.edit}
                        list={list}
                        index={index}
                        onOpen={open}
                        onBack={wide ? null : close}
                        onTab={toTab && (() => toTab(n))}
                        onReady={setReady}
                      />
                    </motion.div>
                  )
                })
              ) : (
                <Empty>{list ? 'Pick a note in the tree, or search the vault.' : null}</Empty>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="grid h-full place-items-center px-6 text-center text-[12.5px] text-fg-3">{children && <div>{children}</div>}</div>
}

function SmallButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="h-7 rounded-md border border-line px-3 text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg">
      {children}
    </button>
  )
}

/** The name row for a new note or drawing, under the header. Enter creates it, Escape leaves. */
function NewFile({ kind, dir, onDone }: { kind: 'note' | 'drawing'; dir: string; onDone: (path: string | null) => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async (): Promise<void> => {
    setBusy(true)
    try {
      onDone(await window.vault.create(dir, name.trim() || 'Untitled', kind))
    } catch (e) {
      toast.error(kind === 'note' ? 'Could not make the note' : 'Could not make the drawing', { description: (e as Error).message })
      setBusy(false)
    }
  }
  return (
    <div data-vault-new className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-surface-2/60 pr-1.5 pl-3">
      {kind === 'note' ? <FileText size={12} className="shrink-0 text-fg-3" /> : <Shapes size={12} className="shrink-0 text-fg-3" />}
      <input
        autoFocus
        value={name}
        disabled={busy}
        spellCheck={false}
        placeholder={kind === 'note' ? 'Name of the new note' : 'Name of the new drawing'}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void go()
          if (e.key === 'Escape') onDone(null)
        }}
        className="h-7 min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none placeholder:text-fg-3"
      />
      <span className="shrink-0 truncate font-mono text-[11px] text-fg-3">{dir ? `${dir}/` : '/'}</span>
      <ReaderButton label="Cancel" onClick={() => onDone(null)}>
        <X size={12} />
      </ReaderButton>
    </div>
  )
}

// ---- The tree

const byName = (a: TreeEntry, b: TreeEntry): number => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))

function childrenOf(list: VaultList): Map<string, TreeEntry[]> {
  const m = new Map<string, TreeEntry[]>()
  const add = (dir: string, e: TreeEntry): void => {
    const l = m.get(dir)
    if (l) l.push(e)
    else m.set(dir, [e])
  }
  for (const d of list.dirs) {
    const i = d.lastIndexOf('/')
    add(i < 0 ? '' : d.slice(0, i), { name: d.slice(i + 1), path: d, dir: true })
  }
  for (const f of list.files) {
    const i = f.path.lastIndexOf('/')
    add(i < 0 ? '' : f.path.slice(0, i), { name: f.path.slice(i + 1), path: f.path, dir: false })
  }
  for (const l of m.values()) l.sort(byName)
  return m
}

const ICON: Record<VaultKind, typeof FileText> = { note: FileText, drawing: Shapes, 'plugin-drawing': Shapes, image: ImageIcon }

function Tree({
  view,
  list,
  current,
  onOpen,
  onFolder
}: {
  view: string
  list: VaultList | null
  current: string | null
  onOpen: (path: string) => void
  onFolder: (dir: string) => void
}) {
  const [open, setOpen] = useOpenFolders(view)
  const children = useMemo(() => (list ? childrenOf(list) : new Map<string, TreeEntry[]>()), [list])
  const rows = useMemo(() => visibleRows((d) => children.get(d) ?? [], open), [children, open])
  const box = useRef<HTMLDivElement>(null)
  const arm = useTreeMotion(box, 'data-vault-row', rows, ROW)
  const arrival = useArrival(!!list)
  const [win, setWin] = useState({ top: 0, height: 600 })
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWin({ top: el.scrollTop, height: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // The open note's folders open with it, so the tree shows where it is.
  useEffect(() => {
    if (!current?.includes('/')) return
    const parts = current.split('/').slice(0, -1)
    const need = parts.map((_, i) => parts.slice(0, i + 1).join('/')).filter((d) => !open.has(d))
    if (need.length) setOpen(new Set([...open, ...need]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current])
  if (!list) return <Empty>{null}</Empty>
  if (!list.files.length && !list.dirs.length) return <Empty>The vault folder is empty.</Empty>
  const first = Math.max(0, Math.floor(win.top / ROW) - OVERSCAN)
  const last = Math.min(rows.length, Math.ceil((win.top + win.height) / ROW) + OVERSCAN)
  const toggle = (r: TreeRow): void => {
    const next = new Set(open)
    if (next.has(r.path)) next.delete(r.path)
    else next.add(r.path)
    arm()
    setOpen(next)
    onFolder(r.path)
  }
  return (
    <>
      <div className="flex h-7 shrink-0 items-center gap-1 pr-1.5 pl-3 text-[11px] text-fg-3">
        <span className="min-w-0 flex-1 truncate font-mono">
          {list.root.split('/').pop()}
        </span>
        <span className="shrink-0">{list.files.length}</span>
        <ReaderButton label="Collapse all" onClick={() => (arm(), setOpen(new Set()))}>
          <ChevronsDownUp size={12} />
        </ReaderButton>
      </div>
      <div
        ref={box}
        role="tree"
        data-vault-tree
        onScroll={(e) => setWin({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
        className={['relative min-h-0 flex-1 overflow-auto outline-none', arrival ?? ''].join(' ')}
      >
        <div style={{ height: rows.length * ROW + 8, position: 'relative' }}>
          <div style={{ position: 'absolute', top: first * ROW, left: 0, right: 0 }}>
            {rows.slice(first, last).map((r) => {
              const kind = r.dir ? null : vaultKind(r.path)
              const Icon = r.dir ? (r.open ? FolderOpen : Folder) : kind ? ICON[kind] : FileText
              const on = r.path === current
              return (
                <div
                  key={r.path}
                  role="treeitem"
                  aria-selected={on}
                  aria-expanded={r.dir ? r.open : undefined}
                  data-vault-row={r.path}
                  onClick={() => (r.dir ? toggle(r) : onOpen(r.path))}
                  style={{ height: ROW, paddingLeft: 8 + r.depth * INDENT }}
                  className={['flex cursor-default items-center gap-1 pr-1.5 text-[12px] select-none', on ? 'bg-brand/[0.1] text-fg' : 'text-fg-2 hover:bg-surface-2/60'].join(' ')}
                >
                  {r.dir ? <ChevronRight size={12} className={['shrink-0 text-fg-3 transition-transform', r.open ? 'rotate-90' : ''].join(' ')} /> : <span className="w-3 shrink-0" />}
                  <Icon size={13} className="shrink-0 text-fg-3" />
                  <span className={['truncate pl-0.5', on ? 'font-medium' : ''].join(' ')}>{r.dir ? r.name : noteTitle(r.name)}</span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
      {list.truncated && <div className="shrink-0 border-t border-line px-3 py-1.5 text-[11px] text-fg-3">Only the first 20,000 files are listed.</div>}
    </>
  )
}

// ---- Search

function SearchResults({ q, onOpen }: { q: string; onOpen: (path: string) => void }) {
  const [r, setR] = useState<VaultSearch | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => onVaultChange(() => setN((x) => x + 1)), [])
  useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      window.vault.search(q).then(
        (x) => live && setR(x),
        () => live && setR({ names: [], text: [], textTotal: 0 })
      )
    }, 90)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [q, n])
  if (!r) return null
  if (!r.names.length && !r.text.length) return <Empty>Nothing in the vault matches.</Empty>
  return (
    <div data-vault-results className="min-h-0 flex-1 overflow-auto py-1">
      {r.names.length > 0 && <Label>Files</Label>}
      {r.names.slice(0, 12).map((h) => {
        const slash = h.path.lastIndexOf('/')
        return (
          <button key={`n:${h.path}`} data-vault-hit={h.path} onClick={() => onOpen(h.path)} className="flex w-full items-baseline gap-1.5 px-3 py-1 text-left hover:bg-surface-2/60">
            <span className="truncate text-[12px] text-fg-2">
              <Marked text={noteTitle(h.path.slice(slash + 1))} offset={slash + 1} at={h.at ?? []} />
            </span>
            {slash > 0 && <span className="min-w-0 truncate font-mono text-[10.5px] text-fg-3">{h.path.slice(0, slash)}</span>}
          </button>
        )
      })}
      {r.text.length > 0 && <Label>{r.textTotal > r.text.length ? `In notes · ${r.text.length} of ${r.textTotal}` : `In notes · ${r.textTotal}`}</Label>}
      {r.text.map((h) => (
        <button key={`t:${h.path}`} data-vault-hit={h.path} onClick={() => onOpen(h.path)} className="block w-full px-3 py-1.5 text-left hover:bg-surface-2/60">
          <div className="truncate text-[12px] font-medium text-fg-2">{noteTitle(h.path.slice(h.path.lastIndexOf('/') + 1))}</div>
          <div className="line-clamp-2 text-[11.5px] leading-snug text-fg-3">
            {h.snippet!.slice(0, h.start)}
            <mark className="rounded-[3px] bg-brand/20 px-px text-fg">{h.snippet!.slice(h.start, h.end)}</mark>
            {h.snippet!.slice(h.end)}
          </div>
        </button>
      ))}
    </div>
  )
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="px-3 pt-2 pb-1 text-[10.5px] font-semibold tracking-[0.04em] text-fg-3 uppercase">{children}</div>
}

/** Name with the matched characters in bold; `at` indexes the whole path, `offset` is where `text` starts. */
function Marked({ text, offset, at }: { text: string; offset: number; at: number[] }) {
  const set = new Set(at)
  return (
    <>
      {[...text].map((c, i) =>
        set.has(offset + i) ? (
          <b key={i} className="font-semibold text-fg">
            {c}
          </b>
        ) : (
          c
        )
      )}
    </>
  )
}

// ---- One open file: its text from disk, the draft being edited, and the save.

type Doc = { text: string; mtime: number; gen: number }
type Conflict = { text: string | null; mtime: number | null }

/**
 * A vault file as text, kept in step with the disk. Edits are saved a short pause after the last change (and on
 * Ctrl+S, and when the view closes), through main's atomic write with the mtime the text was loaded at. When the
 * file changed on disk meanwhile, nothing is saved: `conflict` holds the disk's version until Reload or Keep mine.
 * Without unsaved edits a change on disk simply shows.
 */
function useDoc(path: string, pause: number) {
  const [doc, setDoc] = useState<Doc | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [status, setStatus] = useState<'clean' | 'dirty' | 'saving' | 'saved'>('clean')
  const draft = useRef<string | null>(null)
  const base = useRef<number | null>(null)
  const inFlight = useRef<string | null>(null)
  const blocked = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const take = useCallback((text: string, mtime: number, remount: boolean) => {
    base.current = mtime
    setDoc((d) => ({ text, mtime, gen: (d?.gen ?? 0) + (remount ? 1 : 0) }))
  }, [])

  useEffect(() => {
    let live = true
    void readVault(path).then(
      (f) => {
        if (!live) return
        if (f.kind === 'text') take(f.text, f.mtime, true)
        else setError(f.kind === 'image' ? 'This is a picture.' : f.reason)
      },
      (e: Error) => live && setError(e.message)
    )
    return () => void (live = false)
  }, [path, take])

  useEffect(
    () =>
      onVaultChange((paths) => {
        if (!paths.includes(path)) return
        void readVault(path).then((f) => {
          if (f.kind !== 'text') {
            if (draft.current === null) setError('This file was deleted or moved.')
            else (blocked.current = true), setConflict({ text: null, mtime: null })
            return
          }
          setError(null)
          if (f.mtime === base.current || f.text === inFlight.current) return
          if (draft.current === null) return take(f.text, f.mtime, true)
          if (f.text === draft.current) {
            draft.current = null
            setStatus('clean')
            return take(f.text, f.mtime, false)
          }
          blocked.current = true
          setConflict({ text: f.text, mtime: f.mtime })
        })
      }),
    [path, take]
  )

  const save = useCallback(async (): Promise<void> => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const text = draft.current
    if (text === null || blocked.current || inFlight.current !== null) return
    inFlight.current = text
    setStatus('saving')
    try {
      const r = await window.vault.write(path, text, base.current)
      if (r.ok) {
        base.current = r.mtime
        setDoc((d) => (d ? { ...d, text, mtime: r.mtime } : d))
        if (draft.current === text) {
          draft.current = null
          setStatus('saved')
        } else setStatus('dirty')
      } else {
        blocked.current = true
        setConflict({ text: r.text, mtime: r.mtime })
        setStatus('dirty')
      }
    } catch (e) {
      setStatus('dirty')
      toast.error('Could not save', { description: (e as Error).message })
    } finally {
      inFlight.current = null
    }
    // Typed while the save ran: save that too.
    if (draft.current !== null && !blocked.current) timer.current = setTimeout(() => void save(), pause)
  }, [path, pause])

  const edit = useCallback(
    (text: string) => {
      draft.current = text
      setStatus('dirty')
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => void save(), pause)
    },
    [save, pause]
  )

  /** Conflict: take the disk's version and drop the edits. */
  const reload = (): void => {
    if (!conflict) return
    draft.current = null
    blocked.current = false
    setConflict(null)
    setStatus('clean')
    if (conflict.text === null) setError('This file was deleted or moved.')
    else take(conflict.text, conflict.mtime!, true)
  }
  /** Conflict: write the edits over the disk's version. */
  const keepMine = async (): Promise<void> => {
    const text = draft.current
    if (text === null) return
    const r = await window.vault.write(path, text, null).catch((e: Error) => (toast.error('Could not save', { description: e.message }), null))
    if (!r?.ok) return
    base.current = r.mtime
    blocked.current = false
    draft.current = draft.current === text ? null : draft.current
    setConflict(null)
    setDoc((d) => (d ? { ...d, text, mtime: r.mtime } : d))
    setStatus(draft.current === null ? 'saved' : 'dirty')
  }

  // Closing the note (another note, another tab) saves what is still unsaved.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
      if (draft.current !== null && !blocked.current && inFlight.current === null)
        void window.vault.write(path, draft.current, base.current).then(
          (r) => !r.ok && toast.error('Not saved: the file changed on disk', { description: path }),
          () => {}
        )
    },
    [path]
  )

  return { doc, error, conflict, status, edit, save, reload, keepMine }
}

// ---- The note pane

type PaneProps = {
  path: string
  heading: string | null
  at: number
  edit: boolean
  list: VaultList | null
  index: LinkIndex | null
  onOpen: (path: string, heading?: string | null) => void
  onBack: (() => void) | null
  /** Opens this file in the Vault tab; null where there is no other place for it. */
  onTab: (() => void) | null
  /** Called with the path once there is something to show (its text, or why there is none). */
  onReady?: (path: string) => void
}

/** A picture shows as itself; everything else is text main reads and saves. */
function FilePane(p: PaneProps) {
  return vaultKind(p.path) === 'image' ? <PicturePane {...p} /> : <NotePane {...p} />
}

function PicturePane({ path, list, onBack, onTab, onReady }: PaneProps) {
  useEffect(() => onReady?.(path), [onReady, path])
  return (
    <div data-vault-note={path} className="absolute inset-0 flex flex-col">
      <div className={['flex h-9 shrink-0 items-center gap-2 border-b border-line pr-1.5', onBack ? 'pl-1.5' : 'pl-3'].join(' ')}>
        {onBack && (
          <ReaderButton label="Back to the tree" onClick={onBack}>
            <ArrowLeft size={12} />
          </ReaderButton>
        )}
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-fg">{path.slice(path.lastIndexOf('/') + 1)}</span>
        <TabButton onTab={onTab} />
      </div>
      <div className="relative min-h-0 flex-1">
        <PictureView path={path} list={list} />
      </div>
    </div>
  )
}

function NotePane({
  path,
  heading,
  at,
  edit,
  list,
  index,
  onOpen,
  onBack,
  onTab,
  onReady
}: PaneProps) {
  const kind = vaultKind(path)
  const drawing = kind === 'drawing' || kind === 'plugin-drawing'
  const { doc, error, conflict, status, edit: change, save, reload, keepMine } = useDoc(path, drawing ? 1000 : 700)
  const loaded = !!doc || !!error
  useEffect(() => void (loaded && onReady?.(path)), [loaded, onReady, path])
  const [mode, setMode] = useState<'read' | 'edit'>(edit ? 'edit' : 'read')
  const dark = useDark()
  const name = noteTitle(path.slice(path.lastIndexOf('/') + 1))
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  const toObsidian = (): void => void window.vault.obsidian(path).catch((e: Error) => toast.error('Could not open Obsidian', { description: e.message }))
  const picture = useCallback(
    async (target: string) => {
      const p = index ? resolveLink(target, path, index) : null
      const f = p ? list?.files.find((x) => x.path === p) : null
      const url = f && f.kind === 'image' ? await vaultPicture(f.path, f.mtime) : null
      return url ? { dataURL: url, mimeType: url.slice(5, url.indexOf(';')) } : null
    },
    [index, list, path]
  )

  return (
    <div data-vault-note={path} className="absolute inset-0 flex flex-col">
      <div className={['flex h-9 shrink-0 items-center gap-2 border-b border-line pr-1.5', onBack ? 'pl-1.5' : 'pl-3'].join(' ')}>
        {onBack && (
          <ReaderButton label="Back to the tree" onClick={onBack}>
            <ArrowLeft size={12} />
          </ReaderButton>
        )}
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="max-w-[75%] shrink-0 truncate text-[12.5px] font-medium text-fg">{name}</span>
          {dir && (
            <span className="min-w-0 truncate font-mono text-[11px] text-fg-3" dir="rtl">
              <bdi>{dir}</bdi>
            </span>
          )}
        </div>
        <span data-vault-status={status} className="shrink-0 text-[11px] text-fg-3">
          {status === 'saving' ? 'Saving…' : status === 'dirty' ? 'Edited' : status === 'saved' ? 'Saved' : ''}
        </span>
        {kind === 'note' && <Segmented value={mode} onChange={setMode} />}
        <TabButton onTab={onTab} />
        <ReaderButton label="Open in Obsidian" hint onClick={toObsidian}>
          <ExternalLink size={12} />
        </ReaderButton>
      </div>
      {conflict && (
        <div data-vault-conflict className="flex shrink-0 items-center gap-2 border-b border-[var(--amber)]/25 bg-[var(--amber)]/10 px-3 py-1.5 text-[12px] text-fg-2">
          <span className="min-w-0 flex-1">{conflict.text === null ? 'This file was deleted on disk while you edited it.' : 'This file changed on disk while you edited it.'}</span>
          <button onClick={reload} className="h-6 shrink-0 rounded-md px-2 text-[12px] font-medium text-fg hover:bg-[var(--amber)]/15">
            {conflict.text === null ? 'Discard mine' : 'Reload'}
          </button>
          <button onClick={() => void keepMine()} className="h-6 shrink-0 rounded-md px-2 text-[12px] font-medium text-fg hover:bg-[var(--amber)]/15">
            Keep mine
          </button>
        </div>
      )}
      {kind === 'plugin-drawing' && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface-2/60 px-3 py-1.5 text-[11.5px] text-fg-3">
          <span className="min-w-0 flex-1">Drawn with Obsidian’s Excalidraw plugin: read only here.</span>
          <button onClick={toObsidian} className="h-6 shrink-0 rounded-md px-2 text-[11.5px] font-medium text-fg-2 hover:bg-surface-2 hover:text-fg">
            Edit in Obsidian
          </button>
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {error ? (
          <Empty>{error}</Empty>
        ) : !doc ? null : drawing ? (
          <Suspense fallback={<Empty>Loading the drawing…</Empty>}>
            <Drawing text={doc.text} plugin={kind === 'plugin-drawing'} dark={dark} onChange={change} picture={picture} />
          </Suspense>
        ) : mode === 'edit' ? (
          <Suspense fallback={null}>
            {/* Inside the boundary, so the fade starts when the editor's code has come, not before. */}
            <div className="fade-in absolute inset-0">
              <Editor key={doc.gen} text={doc.text} onChange={change} onSave={() => void save()} />
            </div>
          </Suspense>
        ) : (
          <ReadView path={path} text={doc.text} heading={heading} at={at} list={list} index={index} onOpen={onOpen} />
        )}
      </div>
    </div>
  )
}

function TabButton({ onTab }: { onTab: (() => void) | null }) {
  return onTab ? (
    <ReaderButton label="Open in the Vault tab" hint onClick={onTab}>
      <Maximize2 size={12} />
    </ReaderButton>
  ) : null
}

function Segmented({ value, onChange }: { value: 'read' | 'edit'; onChange: (v: 'read' | 'edit') => void }) {
  // The white pill slides to the chosen side. Its id is this switch's own: another vault view has its own pill.
  const pill = useId()
  const zen = usePref('zen')
  return (
    <span className="flex shrink-0 rounded-md bg-[var(--border)] p-px">
      {(['read', 'edit'] as const).map((m) => (
        <button
          key={m}
          data-vault-mode={m}
          onClick={() => onChange(m)}
          className={[
            'relative h-[22px] rounded-[5px] px-2 text-[11px] font-medium transition-colors',
            m === value ? 'text-fg' : 'text-fg-3 hover:text-fg-2'
          ].join(' ')}
        >
          {m === value && (
            <motion.span
              layoutId={pill}
              transition={layoutTransition(zen, MOVE)}
              className="absolute inset-0 rounded-[5px] bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.15)]"
            />
          )}
          <span className="relative">{m === 'read' ? 'Read' : 'Edit'}</span>
        </button>
      ))}
    </span>
  )
}

function PictureView({ path, list }: { path: string; list: VaultList | null }) {
  const mtime = list?.files.find((f) => f.path === path)?.mtime ?? 0
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => void vaultPicture(path, mtime).then(setUrl), [path, mtime])
  return url ? (
    <div className="absolute inset-0 grid place-items-center overflow-auto p-4">
      <img src={url} alt="" className="max-h-full max-w-full rounded-sm object-contain shadow-[var(--shadow-card)]" />
    </div>
  ) : null
}

// ---- Reading a note

/** What each link of a note leads to: a vault file (with its kind and, for pictures, mtime) or nothing. */
type Targets = Record<string, { path: string; kind: VaultKind; mtime: number } | null>

function targetsOf(body: string, from: string, index: LinkIndex | null, files: Map<string, VaultEntry>): Targets {
  const out: Targets = {}
  if (!index) return out
  for (const l of findLinks(body)) {
    if (l.target in out) continue
    const p = resolveLink(l.target, from, index)
    const f = p ? files.get(p) : undefined
    out[l.target] = f ? { path: f.path, kind: f.kind, mtime: f.kind === 'image' ? f.mtime : 0 } : null
  }
  return out
}

function ReadView({
  path,
  text,
  heading,
  at,
  list,
  index,
  onOpen
}: {
  path: string
  text: string
  heading: string | null
  at: number
  list: VaultList | null
  index: LinkIndex | null
  onOpen: (path: string, heading?: string | null) => void
}) {
  const fm = useMemo(() => splitFrontmatter(text), [text])
  const files = useMemo(() => new Map((list?.files ?? []).map((f) => [f.path, f])), [list])
  // As one string, so the note re-renders when its own links lead somewhere else, not on every write to the vault.
  const targets = JSON.stringify(targetsOf(fm.body, path, index, files))
  const title = noteTitle(path.slice(path.lastIndexOf('/') + 1))
  // Many notes open with `# <their name>`; the name above it would say it twice.
  const ownH1 = fm.body.trimStart().split('\n', 1)[0].trim().toLowerCase() === `# ${title.toLowerCase()}`
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    if (!heading) return void (el.scrollTop = 0)
    const want = headingSlug(heading)
    const h = [...el.querySelectorAll('h1,h2,h3,h4,h5,h6')].find((x) => headingSlug(x.textContent ?? '') === want)
    h?.scrollIntoView({ block: 'start' })
  }, [heading, at, path])
  return (
    <div ref={box} data-vault-read className="absolute inset-0 overflow-auto px-5 py-4">
      <div className="max-w-[760px]">
        {!ownH1 && <h1 className="mb-3 text-[20px] font-semibold tracking-[-0.02em] text-fg">{title}</h1>}
        {fm.props && fm.props.length > 0 && <Properties props={fm.props} />}
        <NoteBody body={fm.body} from={path} targets={targets} onOpen={onOpen} />
        <Backlinks path={path} onOpen={onOpen} />
      </div>
    </div>
  )
}

function Properties({ props }: { props: Prop[] }) {
  return (
    <dl data-vault-props className="mb-4 grid grid-cols-[minmax(80px,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1 rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-[12px]">
      {props.map((p) => (
        <div key={p.key} className="contents">
          <dt className="truncate text-fg-3">{p.key}</dt>
          <dd className="flex min-w-0 flex-wrap gap-1 text-fg-2">
            {Array.isArray(p.value) ? (
              p.value.map((v, i) => (
                <span key={i} className="rounded-full bg-[var(--border)] px-2 text-[11.5px] leading-[18px]">
                  {v}
                </span>
              ))
            ) : (
              <span className="break-words">{p.value || '—'}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

type MdNode = { type: string; value?: string; url?: string; alt?: string; children?: MdNode[]; data?: { hProperties?: Record<string, string> } }

/** `[[note#heading|alias]]` and `![[embed]]` in text nodes become links and images that carry their target. */
function remarkWikilinks() {
  const split = (text: string): MdNode[] => {
    const out: MdNode[] = []
    let last = 0
    for (const m of text.matchAll(WIKILINK)) {
      if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) })
      const l = parseWikilink(m[2], m[1] === '!')
      const props = { 'data-wiki': l.target, 'data-heading': l.heading ?? '' }
      const label = l.alias ?? ([l.target, l.heading].filter(Boolean).join(' › ') || m[2])
      if (l.embed) out.push({ type: 'image', url: '', alt: label, data: { hProperties: props } })
      else out.push({ type: 'link', url: '', children: [{ type: 'text', value: label }], data: { hProperties: props } })
      last = m.index + m[0].length
    }
    if (last < text.length) out.push({ type: 'text', value: text.slice(last) })
    return out
  }
  const walk = (node: MdNode): void => {
    if (!node.children || node.type === 'link' || node.type === 'linkReference') return
    const kids: MdNode[] = []
    for (const c of node.children) {
      const prev = kids[kids.length - 1]
      // "[[a]]" can arrive as several text nodes (the brackets look like a link label to the parser).
      if (c.type === 'text' && prev?.type === 'text') prev.value = (prev.value ?? '') + (c.value ?? '')
      else kids.push(c.type === 'text' ? { ...c } : c)
    }
    node.children = kids.flatMap((c) => (c.type === 'text' && c.value?.includes('[[') ? split(c.value) : (walk(c), [c])))
  }
  return (tree: MdNode) => walk(tree)
}

const PLUGINS = { remarkPlugins: [remarkGfm, remarkWikilinks], rehypePlugins: [[rehypeHighlight, { detect: false, ignoreMissing: true }]] as never }

/**
 * The note's Markdown. No raw HTML is rendered (no rehype-raw), so a script in a note stays text. Links to the
 * web open in the browser through the app's window handler; links into the vault open here.
 */
const NoteBody = memo(function NoteBody({
  body,
  from,
  targets,
  onOpen
}: {
  body: string
  from: string
  targets: string
  onOpen: (path: string, heading?: string | null) => void
}) {
  const t = JSON.parse(targets) as Targets
  const decode = (href: string): string => {
    try {
      return decodeURIComponent(href.split('#')[0])
    } catch {
      return href.split('#')[0]
    }
  }
  return (
    <div className="chat-md vault-md">
      <Markdown
        {...PLUGINS}
        components={{
          a: ({ href, children, node: _node, ...rest }) => {
            const p = rest as Record<string, string | undefined>
            const wiki = p['data-wiki']
            if (wiki !== undefined) {
              const to = wiki ? t[wiki] : { path: from, kind: 'note' as const, mtime: 0 }
              if (!to)
                return (
                  <Hint label="Not in the vault">
                    <span data-vault-unresolved={wiki} className="vault-unresolved">
                      {children}
                    </span>
                  </Hint>
                )
              return (
                <a href="#" data-vault-link={to.path} className="vault-link" onClick={(e) => (e.preventDefault(), onOpen(to.path, p['data-heading'] || null))}>
                  {children}
                </a>
              )
            }
            if (href && /^https?:/i.test(href))
              return (
                <a href={href} target="_blank" rel="noreferrer">
                  {children}
                </a>
              )
            if (href?.startsWith('#')) return <a href="#" onClick={(e) => (e.preventDefault(), onOpen(from, href.slice(1)))}>{children}</a>
            const to = href ? t[decode(href)] : null
            if (to)
              return (
                <a href="#" data-vault-link={to.path} className="vault-link" onClick={(e) => (e.preventDefault(), onOpen(to.path, href!.includes('#') ? href!.slice(href!.indexOf('#') + 1) : null))}>
                  {children}
                </a>
              )
            return <span className="vault-unresolved">{children}</span>
          },
          img: ({ src, alt, node: _node, ...rest }) => {
            const p = rest as Record<string, string | undefined>
            const wiki = p['data-wiki']
            const key = wiki ?? (typeof src === 'string' ? decode(src) : '')
            const to = t[key]
            if (!to) return <span className="vault-unresolved">{wiki !== undefined ? `![[${alt}]]` : alt}</span>
            if (to.kind === 'image') return <VaultImage path={to.path} mtime={to.mtime} alt={alt ?? ''} />
            return (
              <a href="#" className="vault-embed" onClick={(e) => (e.preventDefault(), onOpen(to.path))}>
                {to.kind === 'note' ? <FileText size={12} /> : <Shapes size={12} />}
                {noteTitle(to.path.slice(to.path.lastIndexOf('/') + 1))}
              </a>
            )
          },
        }}
      >
        {body}
      </Markdown>
    </div>
  )
})

function VaultImage({ path, mtime, alt }: { path: string; mtime: number; alt: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void vaultPicture(path, mtime).then((u) => live && setUrl(u))
    return () => void (live = false)
  }, [path, mtime])
  return url ? <img src={url} alt={alt} className="max-w-full rounded-md" /> : <span className="text-fg-3">{alt}</span>
}

/** The notes that link here, fetched again whenever a note changes on disk. */
function Backlinks({ path, onOpen }: { path: string; onOpen: (path: string) => void }) {
  const [links, setLinks] = useState<VaultBacklink[] | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => onVaultChange((paths) => paths.some((p) => p.toLowerCase().endsWith('.md')) && setN((x) => x + 1)), [])
  useEffect(() => {
    let live = true
    void window.vault.backlinks(path).then(
      (l) => live && setLinks(l),
      () => live && setLinks([])
    )
    return () => void (live = false)
  }, [path, n])
  if (!links) return null
  return (
    <section data-vault-backlinks className="mt-8 border-t border-line pt-3">
      <div className="mb-1.5 text-[10.5px] font-semibold tracking-[0.04em] text-fg-3 uppercase">
        Backlinks · {links.length}
      </div>
      {links.length === 0 && <p className="text-[12px] text-fg-3">No note links here.</p>}
      {links.map((b) => (
        <button key={b.path} data-vault-backlink={b.path} onClick={() => onOpen(b.path)} className="-mx-2 block w-[calc(100%+1rem)] rounded-md px-2 py-1.5 text-left hover:bg-surface-2">
          <div className="truncate text-[12px] font-medium text-fg-2">{noteTitle(b.path.slice(b.path.lastIndexOf('/') + 1))}</div>
          {b.line && <div className="truncate text-[11.5px] text-fg-3">{b.line}</div>}
        </button>
      ))}
    </section>
  )
}

