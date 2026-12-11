import { ChevronRight, ChevronsDownUp, File, FileDiff, Folder, FolderOpen, RotateCw, Search, X } from 'lucide-react'
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '../../../../../shared/protocol'
import { ancestors, type FindResult, type Mark, rollUp, type TreeData, type TreeEntry, type TreeRow, visibleRows } from '../../../../../shared/tree.mts'
import { openDiff, openFile, useSessionRefresh } from '@/lib/sidepanel'
import { getTree, setTree } from '@/lib/explorer'
import { STATUS } from './Changes'
import { ReaderButton } from './Reader'
import { Hint } from '@/components/ui/tooltip'
import { useTreeMotion } from './treeMotion'

/** Fixed row height, so a row's place is known without measuring and only the visible rows are drawn. */
const ROW = 22
const OVERSCAN = 20
const INDENT = 12
/** Filter results drawn at most; the header says how many matched. */
const HITS_MAX = 500

const MARK: Record<Mark, { letter: string; cls: string; label: string }> = {
  ...STATUS,
  untracked: { letter: 'U', cls: 'text-[var(--ok-text)]', label: 'Untracked' }
}

type Row = (TreeRow & { at?: undefined }) | { path: string; name: string; dir: false; depth: 0; open: false; loading: false; at: number[] }

/**
 * The session's folder as a tree: folders load when opened, git marks on files and folders, a fuzzy name filter.
 * Lists come from main (window.files.tree), which only names what git lists in the folder; outside git it reads
 * each folder when it is opened.
 */
export function Explorer({ s, current }: { s: Session; current: string | null }) {
  const saved = useMemo(() => getTree(s.id), [s.id])
  const [data, setData] = useState<Omit<TreeData, 'children'> | null>(null)
  const [children, setChildren] = useState<Map<string, TreeEntry[]>>(() => new Map())
  const [open, setOpen] = useState<Set<string>>(() => new Set(saved.open))
  const [query, setQuery] = useState(saved.filter)
  const [found, setFound] = useState<FindResult | null>(null)
  const [cursor, setCursor] = useState<string | null>(saved.cursor)
  const openRef = useRef(open)
  openRef.current = open
  const q = useDeferredValue(query.trim())
  const qRef = useRef(q)
  qRef.current = q

  // Every refresh lists the root and the open folders again in one call, and the filter's matches.
  const { busy, again } = useSessionRefresh(s, async (live) => {
    const dirs = ['', ...openRef.current]
    const d = await window.files.tree(s.id, dirs, true).catch((e: Error) => ({ root: null, git: false, children: {}, marks: {}, truncated: false, error: e.message }))
    if (!live()) return
    const { children: c, ...rest } = d
    setData(rest)
    // A folder opened while this refresh ran is not in the reply; keep the entries it got meanwhile.
    setChildren((prev) => {
      const next = new Map(Object.entries(c))
      for (const p of openRef.current) if (!next.has(p) && prev.has(p)) next.set(p, prev.get(p)!)
      return next
    })
    if (qRef.current) await find(qRef.current)
  })

  const box = useRef<HTMLDivElement>(null)
  // Set below, once the rows are known; toggle only calls it.
  const armRef = useRef<() => void>(() => {})
  const arm = useCallback(() => armRef.current(), [])

  const seq = useRef(0)
  const find = useCallback(
    async (text: string): Promise<void> => {
      const n = ++seq.current
      const r = await window.files.find(s.id, text, HITS_MAX).catch(() => ({ hits: [], total: 0 }))
      if (n === seq.current) setFound(r)
    },
    [s.id]
  )
  useEffect(() => {
    if (!q) {
      seq.current++
      setFound(null)
      return
    }
    const t = setTimeout(() => void find(q), 60)
    return () => clearTimeout(t)
  }, [q, find])

  /** Open or close a folder; its entries load the first time. */
  const toggle = useCallback(
    (path: string, to?: boolean): void => {
      const next = new Set(openRef.current)
      const want = to ?? !next.has(path)
      if (want === next.has(path)) return
      if (want) next.add(path)
      else next.delete(path)
      arm()
      setOpen(next)
      if (want && !children.has(path))
        void window.files.tree(s.id, [path], false).then((d) => setChildren((m) => new Map([...m, ...Object.entries(d.children)])))
    },
    [children, s.id, arm]
  )

  const marks = data?.marks ?? {}
  const folderMarks = useMemo(() => rollUp(data?.marks ?? {}), [data?.marks])
  const rows: Row[] = useMemo(() => {
    if (q && found) return found.hits.map((h) => ({ path: h.path, name: h.path.slice(h.path.lastIndexOf('/') + 1), dir: false, depth: 0, open: false, loading: false, at: h.at }))
    return visibleRows((d) => children.get(d), open)
  }, [q, found, children, open])
  const root = data?.root ?? null
  // The reader's file as a tree path: absolute under the root, or relative as a chat link wrote it.
  const currentRel = !current ? null : current.startsWith('/') ? (root && current.startsWith(root + '/') ? current.slice(root.length + 1) : null) : current.replace(/^\.\//, '')

  // ---- Scrolling and the window of drawn rows

  armRef.current = useTreeMotion(box, 'data-tree-row', rows, ROW)
  const [win, setWin] = useState({ top: 0, height: 600 })
  const restored = useRef(false)
  useLayoutEffect(() => {
    const el = box.current
    if (!el || restored.current || !rows.length) return
    restored.current = true
    el.scrollTop = q ? 0 : saved.scroll
    setWin({ top: el.scrollTop, height: el.clientHeight })
  }, [rows.length, q, saved.scroll])
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWin({ top: el.scrollTop, height: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Kept per session, a little after the last change, so scrolling does not write on every frame; and once
  // more when the explorer goes away (a file opened, the tab switched), so the last move is not lost.
  const latest = useRef({ open, cursor, filter: query, scroll: saved.scroll })
  latest.current = { open, cursor, filter: query, scroll: q || !restored.current ? latest.current.scroll : win.top }
  useEffect(() => {
    const t = setTimeout(() => setTree(s.id, { ...latest.current, open: [...latest.current.open] }), 250)
    return () => clearTimeout(t)
  }, [s.id, open, cursor, query, q, win.top])
  useEffect(() => () => setTree(s.id, { ...latest.current, open: [...latest.current.open] }), [s.id])

  const first = Math.max(0, Math.floor(win.top / ROW) - OVERSCAN)
  const last = Math.min(rows.length, Math.ceil((win.top + win.height) / ROW) + OVERSCAN)
  const at = cursor ? rows.findIndex((r) => r.path === cursor) : -1

  const reveal = (i: number): void => {
    const el = box.current
    if (!el) return
    if (i * ROW < el.scrollTop) el.scrollTop = i * ROW
    else if ((i + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (i + 1) * ROW - el.clientHeight
  }
  const moveTo = (i: number): void => {
    if (!rows.length) return
    const k = Math.max(0, Math.min(rows.length - 1, i))
    setCursor(rows[k].path)
    reveal(k)
  }

  const activate = (r: Row, diff = false): void => {
    if (r.dir) return toggle(r.path)
    if (!root) return
    const m = marks[r.path]
    // A deleted file has nothing to read; its diff shows what it was.
    if (m && (diff || m === 'deleted')) return openDiff(s.id, r.path)
    openFile(s.id, `${root}/${r.path}`, null)
  }

  const filterBox = useRef<HTMLInputElement>(null)
  const onKey = (e: React.KeyboardEvent): void => {
    const r = at >= 0 ? rows[at] : undefined
    const page = Math.max(1, Math.floor((box.current?.clientHeight ?? 400) / ROW) - 1)
    switch (e.key) {
      case 'ArrowDown':
        return e.preventDefault(), moveTo(at + 1)
      case 'ArrowUp':
        return e.preventDefault(), moveTo(at < 0 ? rows.length - 1 : at - 1)
      case 'PageDown':
        return e.preventDefault(), moveTo(at + page)
      case 'PageUp':
        return e.preventDefault(), moveTo(at - page)
      case 'Home':
        return e.preventDefault(), moveTo(0)
      case 'End':
        return e.preventDefault(), moveTo(rows.length - 1)
      case 'ArrowRight':
        e.preventDefault()
        if (r?.dir && !r.open) return toggle(r.path, true)
        if (r?.dir && r.open) return moveTo(at + 1)
        return
      case 'ArrowLeft': {
        e.preventDefault()
        if (r?.dir && r.open) return toggle(r.path, false)
        const parent = r ? ancestors(r.path).pop() : undefined
        if (parent && !q) return moveTo(rows.findIndex((x) => x.path === parent))
        return
      }
      case 'Enter':
        e.preventDefault()
        if (r) activate(r, e.shiftKey)
        return
      case 'Escape':
        if (query) {
          e.preventDefault()
          setQuery('')
        }
        return
    }
    // Typing a name while the list has focus starts the filter.
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) filterBox.current?.focus()
  }

  // No slide here: the list also jumps back to its top.
  const collapse = (): void => {
    setOpen(new Set())
    if (box.current) box.current.scrollTop = 0
  }

  return (
    <div data-explorer className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line pr-1.5 pl-3">
        <Search size={12} className="shrink-0 text-fg-3" />
        <input
          ref={filterBox}
          data-explorer-filter
          value={query}
          spellCheck={false}
          placeholder="Filter files"
          onChange={(e) => {
            setQuery(e.target.value)
            setCursor(null)
            if (box.current) box.current.scrollTop = 0
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'Enter') {
              e.preventDefault()
              const k = at >= 0 ? at : 0
              if (e.key === 'Enter' && rows[k]) return activate(rows[k], e.shiftKey)
              box.current?.focus()
              moveTo(at >= 0 ? at + 1 : 0)
            } else if (e.key === 'Escape' && query) {
              e.preventDefault()
              setQuery('')
            }
          }}
          className="h-7 min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none placeholder:text-fg-3"
        />
        {q && found && (
          <Hint label={found.partial ? 'Not a git repository: the search skipped dependencies, build output and caches, and stopped early.' : null}>
            <span data-explorer-count className="shrink-0 font-mono text-[11px] text-fg-3">
              {found.total > found.hits.length ? `${found.hits.length} of ${found.total}` : found.total}
              {found.partial ? '+' : ''}
            </span>
          </Hint>
        )}
        {query ? (
          <ReaderButton label="Clear filter" onClick={() => setQuery('')}>
            <X size={12} />
          </ReaderButton>
        ) : (
          <ReaderButton label="Collapse all" onClick={collapse}>
            <ChevronsDownUp size={12} />
          </ReaderButton>
        )}
        <ReaderButton label="Refresh" onClick={again}>
          <RotateCw size={12} className={busy ? 'motion-app motion-safe:animate-spin' : ''} />
        </ReaderButton>
      </div>
      <div
        ref={box}
        role="tree"
        tabIndex={0}
        data-explorer-list
        onKeyDown={onKey}
        onScroll={(e) => setWin({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
        className="relative min-h-0 flex-1 overflow-auto outline-none"
      >
        {data?.error ? (
          <Empty text={data.error} />
        ) : data && !rows.length ? (
          <Empty text={q ? 'No file matches.' : 'This folder is empty.'} />
        ) : (
          <div style={{ height: rows.length * ROW + 8, position: 'relative' }}>
            <div style={{ position: 'absolute', top: first * ROW + 4, left: 0, right: 0 }}>
              {rows.slice(first, last).map((r, i) => (
                <TreeLine
                  key={r.path}
                  r={r}
                  mark={r.dir ? folderMarks.get(r.path) : marks[r.path]}
                  cursor={first + i === at}
                  current={r.path === currentRel}
                  onClick={(e) => {
                    setCursor(r.path)
                    // Opening a file unmounts the explorer before this render; the save on unmount needs the row.
                    latest.current.cursor = r.path
                    activate(r, e.altKey)
                  }}
                  onDiff={() => {
                    setCursor(r.path)
                    activate(r, true)
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
      {data?.truncated && (
        <div className="shrink-0 border-t border-line px-3 py-1.5 text-[11px] text-fg-3">
          {data.git ? 'Only the first 200,000 files are listed.' : 'A folder with more than 5,000 entries shows only the first 5,000.'}
        </div>
      )}
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <div className="grid h-full place-items-center px-6 text-center text-[12.5px] text-fg-3">{text}</div>
}

function TreeLine({
  r,
  mark,
  cursor,
  current,
  onClick,
  onDiff
}: {
  r: Row
  mark: Mark | undefined
  cursor: boolean
  current: boolean
  onClick: (e: React.MouseEvent) => void
  onDiff: () => void
}) {
  const m = mark ? MARK[mark] : null
  const Icon = r.dir ? (r.open ? FolderOpen : Folder) : File
  const slash = r.path.lastIndexOf('/')
  return (
    <div
      role="treeitem"
      aria-selected={cursor}
      aria-expanded={r.dir ? r.open : undefined}
      data-tree-row={r.path}
      data-mark={mark}
      onClick={onClick}
      style={{ height: ROW, paddingLeft: 8 + r.depth * INDENT }}
      className={[
        'group flex cursor-default items-center gap-1 pr-1.5 text-[12px] select-none',
        cursor ? 'bg-surface-2' : current ? 'bg-brand/[0.08]' : 'hover:bg-surface-2/60'
      ].join(' ')}
    >
      {r.dir ? (
        <ChevronRight size={12} className={['shrink-0 text-fg-3 transition-transform', r.open ? 'rotate-90' : ''].join(' ')} />
      ) : (
        <span className="w-3 shrink-0" />
      )}
      <Icon size={13} className={['shrink-0', r.dir ? 'text-fg-3' : 'text-fg-3/80'].join(' ')} />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5 pl-0.5">
        <span className={['truncate', m ? m.cls : 'text-fg-2', mark === 'deleted' && !r.dir ? 'line-through' : '', current ? 'font-medium' : ''].join(' ')}>
          {r.at ? <Marked text={r.name} offset={slash + 1} at={r.at} /> : r.name}
        </span>
        {r.at && slash > 0 && (
          <span className="min-w-0 truncate font-mono text-[11px] text-fg-3" dir="rtl">
            <bdi>
              <Marked text={r.path.slice(0, slash)} offset={0} at={r.at} />
            </bdi>
          </span>
        )}
      </span>
      {m && !r.dir && mark !== 'deleted' && (
        <span className="hidden shrink-0 group-hover:block" onClick={(e) => e.stopPropagation()}>
          <ReaderButton label="Show diff" onClick={onDiff}>
            <FileDiff size={12} />
          </ReaderButton>
        </span>
      )}
      {m &&
        (r.dir ? (
          <span className={['size-1.5 shrink-0 rounded-full bg-current', m.cls].join(' ')} aria-label={m.label} />
        ) : (
            <span className={['w-3 shrink-0 text-center font-mono text-[10.5px] font-semibold', m.cls].join(' ')}>{m.letter}</span>
        ))}
      {r.loading && <span className="shrink-0 text-[10.5px] text-fg-3">…</span>}
    </div>
  )
}

/** Text with the characters the filter matched in bold. `at` indexes the whole path; `offset` is where `text` starts in it. */
function Marked({ text, offset, at }: { text: string; offset: number; at: number[] }) {
  const set = new Set(at)
  const out: React.ReactNode[] = []
  let run = ''
  let hit = false
  const flush = (k: number): void => {
    if (!run) return
    out.push(hit ? <b key={k} className="font-semibold text-fg">{run}</b> : run)
    run = ''
  }
  for (let i = 0; i < text.length; i++) {
    const h = set.has(offset + i)
    if (h !== hit) {
      flush(i)
      hit = h
    }
    run += text[i]
  }
  flush(text.length)
  return <>{out}</>
}
