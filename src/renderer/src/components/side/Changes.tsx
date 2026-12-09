import { ChevronRight, FileSymlink, GitBranch, RotateCw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Changes as ChangesData, DiffFile, DiffStatus } from '../../../../../shared/files.mts'
import type { Session } from '../../../../../shared/protocol'
import { openFile, useSessionRefresh } from '@/lib/sidepanel'
import { ReaderButton } from './Reader'

/** Diff lines drawn per file before "Show all". */
const LINES_MAX = 1200

export const STATUS: Record<DiffStatus, { letter: string; cls: string; label: string }> = {
  added: { letter: 'A', cls: 'text-[var(--ok-text)]', label: 'Added' },
  deleted: { letter: 'D', cls: 'text-[var(--bad-text)]', label: 'Deleted' },
  modified: { letter: 'M', cls: 'text-[var(--amber)]', label: 'Modified' },
  renamed: { letter: 'R', cls: 'text-[var(--blue)]', label: 'Renamed' }
}

/** What the session changed in its folder: a file list, each with its diff. Refreshes while the session works. */
export function Changes({ s, focus }: { s: Session; focus?: { path: string; at: number } | null }) {
  const [data, setData] = useState<ChangesData | null>(null)
  const { busy, again } = useSessionRefresh(s, (live) =>
    window.files.changes(s.id).then(
      (d) => live() && setData(d),
      (e: Error) => live() && setData({ root: null, base: null, branch: null, files: [], more: 0, error: e.message })
    )
  )

  const totals = useMemo(() => (data?.files ?? []).reduce((a, f) => ({ add: a.add + f.added, del: a.del + f.removed }), { add: 0, del: 0 }), [data])
  const files = data?.files ?? []
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3 text-[12px]">
        <span className="font-medium text-fg">
          {files.length} {files.length === 1 ? 'file' : 'files'}
        </span>
        {files.length > 0 && (
          <span className="font-mono text-[11px]">
            <span className="text-[var(--ok-text)]">+{totals.add}</span> <span className="text-[var(--bad-text)]">−{totals.del}</span>
          </span>
        )}
        <span className="ml-auto flex min-w-0 items-center gap-1 truncate text-[11px] text-fg-3">
          {data?.base && (
            <>
              <GitBranch size={11} className="shrink-0" />
              <span className="truncate">
                {data.branch ?? 'HEAD'} against <span className="font-mono">{data.base.ref}</span> · <span className="font-mono">{data.base.commit}</span>
              </span>
            </>
          )}
        </span>
        <ReaderButton label="Refresh" onClick={again}>
          <RotateCw size={12} className={busy ? 'animate-spin' : ''} />
        </ReaderButton>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {data?.error ? (
          <Empty text={data.error} />
        ) : data && !files.length ? (
          <Empty text="No changes against the base branch yet." />
        ) : (
          files.map((f) => (
            <FileDiff
              key={`${f.oldPath ?? ''}>${f.path}`}
              s={s}
              f={f}
              root={data?.root ?? null}
              open={files.length <= 20}
              focusAt={focus?.path === f.path ? focus.at : undefined}
            />
          ))
        )}
        {data && data.more > 0 && <div className="px-3 py-2 text-[11.5px] text-fg-3">{data.more} more untracked files not shown.</div>}
      </div>
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <div className="grid h-full place-items-center px-6 text-center text-[12.5px] text-fg-3">{text}</div>
}

function FileDiff({ s, f, root, open: initial, focusAt }: { s: Session; f: DiffFile; root: string | null; open: boolean; focusAt?: number }) {
  const [open, setOpen] = useState(initial)
  const [all, setAll] = useState(false)
  const head = useRef<HTMLDivElement>(null)
  // Opened from the explorer: open this file's diff and scroll it to the top. Only fresh requests, so a diff
  // the user closed stays closed when the list refreshes.
  useEffect(() => {
    if (!focusAt || Date.now() - focusAt > 10_000) return
    setOpen(true)
    requestAnimationFrame(() => head.current?.scrollIntoView({ block: 'start' }))
  }, [focusAt])
  const st = STATUS[f.status]
  const slash = f.path.lastIndexOf('/')
  const lines = useMemo(() => f.hunks.flatMap((h) => [{ kind: 'hunk' as const, text: h.header, old: null, new: null }, ...h.lines]), [f])
  const shown = all ? lines : lines.slice(0, LINES_MAX)
  const firstChange = f.hunks.flatMap((h) => h.lines).find((l) => l.kind === 'add')?.new ?? f.hunks[0]?.lines[0]?.new ?? null
  const abs = root ? `${root}/${f.path}` : f.path
  return (
    <div className="border-b border-line">
      <div
        ref={head}
        role="button"
        data-diff-file={f.path}
        onClick={() => setOpen((o) => !o)}
        className="group sticky top-0 z-[1] flex h-8 cursor-default items-center gap-2 bg-surface px-2 text-[12px] hover:bg-surface-hover"
      >
        <ChevronRight size={12} className={['shrink-0 text-fg-3 transition-transform', open ? 'rotate-90' : ''].join(' ')} />
        <span className={['w-3 shrink-0 text-center font-mono text-[11px] font-semibold', st.cls].join(' ')} title={st.label}>
          {st.letter}
        </span>
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5 font-mono">
          <span className="truncate text-fg">{f.path.slice(slash + 1)}</span>
          <span className="min-w-0 truncate text-[11px] text-fg-3" dir="rtl">
            {f.oldPath && f.status === 'renamed' ? `${f.oldPath} →` : f.path.slice(0, Math.max(0, slash))}
          </span>
        </span>
        <span className="shrink-0 font-mono text-[11px]">
          {f.added > 0 && <span className="text-[var(--ok-text)]">+{f.added}</span>} {f.removed > 0 && <span className="text-[var(--bad-text)]">−{f.removed}</span>}
        </span>
        {f.status !== 'deleted' && (
          <span className="opacity-0 group-hover:opacity-100" onClick={(e) => e.stopPropagation()}>
            <ReaderButton label="Open file" onClick={() => openFile(s.id, abs, firstChange)}>
              <FileSymlink size={12} />
            </ReaderButton>
          </span>
        )}
      </div>
      {open &&
        (f.binary ? (
          <div className="px-8 pb-2 text-[11.5px] text-fg-3">Binary file</div>
        ) : !lines.length ? (
          <div className="px-8 pb-2 text-[11.5px] text-fg-3">{f.status === 'renamed' ? 'Renamed, same content' : 'Empty file'}</div>
        ) : (
          <div className="side-diff">
            {shown.map((l, i) =>
              l.kind === 'hunk' ? (
                <div key={i} className="sd sd-hunk">
                  <span className="sd-n" />
                  <span className="sd-n" />
                  <span className="sd-t">{l.text}</span>
                </div>
              ) : (
                <div key={i} className={`sd sd-${l.kind}`}>
                  <span className="sd-n">{l.old ?? ''}</span>
                  <span className="sd-n">{l.new ?? ''}</span>
                  <span className="sd-t">
                    <span className="sd-sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
                    {l.text}
                  </span>
                </div>
              )
            )}
            {!all && lines.length > LINES_MAX && (
              <button onClick={() => setAll(true)} className="w-full py-1.5 text-[11.5px] text-fg-3 hover:text-fg">
                Show all {lines.length} lines
              </button>
            )}
          </div>
        ))}
    </div>
  )
}
