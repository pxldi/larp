import { Hint } from '@/components/ui/tooltip'
import { ArrowLeft, Check, Copy, ExternalLink, FileText, ImageOff, RotateCw } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import { toast } from 'sonner'
import { type FileView, hrefRef, kindOf, langOf } from '../../../../../shared/files.mts'
import { fileSize } from '../../../../../shared/media.mts'
import type { Session } from '../../../../../shared/protocol'
import { highlightLines } from '@/lib/highlight.mts'
import { type OpenFile, openFile } from '@/lib/sidepanel'

/** The parent folder of a path, and a path taken from it (`..` and `.` resolved). Posix paths only. */
const dirOf = (p: string): string => p.slice(0, p.lastIndexOf('/')) || '/'
function joinPath(dir: string, rel: string): string {
  if (rel.startsWith('/') || rel.startsWith('~')) return rel
  const out = dir.split('/')
  for (const part of rel.split('/')) {
    if (part === '..') out.pop()
    else if (part && part !== '.') out.push(part)
  }
  return out.join('/') || '/'
}

/** A file read through main, again whenever `again` changes (the session finished a turn). */
function useFile(session: string, path: string | null, again: unknown): { view: FileView | null; reload: () => void } {
  const [view, setView] = useState<FileView | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!path) return setView(null)
    let live = true
    window.files.read(session, path).then(
      (v) => live && setView(v),
      (e: Error) => live && setView({ kind: 'refused', path, rel: null, reason: e.message })
    )
    return () => void (live = false)
  }, [session, path, again, n])
  return { view, reload: () => setN((x) => x + 1) }
}

export function Reader({ s, file, recent, onBack }: { s: Session; file: OpenFile | null; recent: string[]; onBack?: () => void }) {
  const { view, reload } = useFile(s.id, file?.path ?? null, s.status)
  const [source, setSource] = useState(false)
  // A Markdown link to a line means that line: show the source there.
  useEffect(() => setSource(!!file?.line && file.line > 1 && kindOf(file.path) === 'markdown'), [file?.path, file?.at])

  if (!file)
    return (
      <div className="flex h-full flex-col gap-3 overflow-auto px-4 py-6 text-[12.5px] text-fg-3">
        <div className="flex items-center gap-2 text-fg-2">
          <FileText size={14} /> No file open
        </div>
        <p>Click a file path in the chat to read it here.</p>
        {recent.length > 0 && (
          <div className="mt-2 flex flex-col">
            <div className="mb-1 text-[10.5px] font-semibold tracking-[0.04em] text-fg-3 uppercase">Recent</div>
            {recent.map((p) => (
              <button
                key={p}
                onClick={() => openFile(s.id, p, null)}
                className="truncate rounded-md px-2 py-1 text-left font-mono text-[11.5px] text-fg-2 hover:bg-surface-2 hover:text-fg"
              >
                {p}
              </button>
            ))}
          </div>
        )}
      </div>
    )

  const shown = view?.path ?? file.path
  const name = shown.split('/').pop()
  const where = view?.rel ? dirOf('/' + view.rel).slice(1) : dirOf(shown)
  const md = view?.kind === 'text' && kindOf(view.path) === 'markdown'
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={['flex h-9 shrink-0 items-center gap-2 border-b border-line pr-3', onBack ? 'pl-1.5' : 'pl-3'].join(' ')}>
        {onBack && (
          <ReaderButton label="Back to files" onClick={onBack}>
            <ArrowLeft size={12} />
          </ReaderButton>
        )}
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="max-w-[75%] shrink-0 truncate font-mono text-[12px] font-medium text-fg">{name}</span>
          <span className="min-w-0 truncate font-mono text-[11px] text-fg-3" dir="rtl">
            {where}
          </span>
        </div>
        {md && <Segmented value={source ? 'Source' : 'Preview'} options={['Preview', 'Source']} onChange={(v) => setSource(v === 'Source')} />}
        <ReaderButton label="Reload" onClick={reload}>
          <RotateCw size={12} />
        </ReaderButton>
        <CopyPath path={shown} />
        <ReaderButton
          label="Open in editor"
          hint
          onClick={() =>
            void window.files.openInEditor(s.id, file.path, file.line).catch((e: Error) => toast.error('Could not open the editor', { description: e.message }))
          }
        >
          <ExternalLink size={12} />
        </ReaderButton>
      </div>
      <div className="relative min-h-0 flex-1">
        {!view ? null : view.kind === 'text' ? (
          md && !source ? (
            <MarkdownView s={s} path={view.path} text={view.text} />
          ) : (
            <CodeView key={view.path} text={view.text} lang={langOf(view.path)} line={file.line} end={file.end ?? null} at={file.at} />
          )
        ) : view.kind === 'image' ? (
          <ImageView url={view.url} size={view.size} />
        ) : (
          <div className="grid h-full place-items-center px-6 text-center text-[12.5px] text-fg-3">
            <div className="flex flex-col items-center gap-2">
              <ImageOff size={18} className="opacity-60" />
              {noteFor(view)}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function noteFor(v: FileView): string {
  if (v.kind === 'missing' || v.kind === 'refused') return v.reason
  if (v.kind === 'dir') return 'This is a folder.'
  if (v.kind === 'binary') return `A binary file (${fileSize(v.size)}).`
  if (v.kind === 'too-large') return `Too large to show here (${fileSize(v.size)}).`
  return ''
}

function Segmented({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <span className="flex shrink-0 rounded-md bg-[var(--border)] p-px">
      {options.map((m) => (
        <button
          key={m}
          onClick={() => onChange(m)}
          className={[
            'h-[22px] rounded-[5px] px-2 text-[11px] font-medium transition-colors',
            m === value ? 'bg-surface text-fg shadow-[0_1px_2px_rgb(0_0_0/0.15)]' : 'text-fg-3 hover:text-fg-2'
          ].join(' ')}
        >
          {m}
        </button>
      ))}
    </span>
  )
}

/** A panel button. `label` is its accessible name; `hint` shows it as a tooltip, for an icon that does not say what it does. */
export function ReaderButton({ label, hint, onClick, children, on }: { label: string; hint?: boolean; onClick: () => void; children: React.ReactNode; on?: boolean }) {
  return (
    <Hint label={hint ? label : null}>
      <button
        aria-label={label}
        onClick={onClick}
        className={[
          'grid size-6 shrink-0 place-items-center rounded-md transition-colors hover:bg-surface-2 hover:text-fg',
          on ? 'bg-surface-2 text-fg' : 'text-fg-3'
        ].join(' ')}
      >
        {children}
      </button>
    </Hint>
  )
}

function CopyPath({ path }: { path: string }) {
  const [done, setDone] = useState(false)
  return (
    <ReaderButton
      label={done ? 'Copied' : 'Copy path'}
      onClick={() => {
        window.larp.copy(path)
        setDone(true)
        setTimeout(() => setDone(false), 1200)
      }}
    >
      {done ? <Check size={12} /> : <Copy size={12} />}
    </ReaderButton>
  )
}

/** Line height of the code view, fixed so a line's place is known without measuring (scroll to line, windowing). */
const LH = 19
const OVERSCAN = 40

/** Code with line numbers, highlighted, drawn only around what is visible; scrolled so `line` sits near the top.
 * `end` marks the lines from `line` to it. */
function CodeView({ text, lang, line, end = null, at }: { text: string; lang: string | null; line: number | null; end?: number | null; at: number }) {
  const lines = useMemo(() => highlightLines(text.replace(/\n$/, ''), lang), [text, lang])
  const box = useRef<HTMLDivElement>(null)
  const [win, setWin] = useState({ top: 0, height: 800 })
  const gutter = String(lines.length).length
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const target = line && line > 0 ? Math.max(0, (Math.min(line, lines.length) - 1) * LH - el.clientHeight / 3) : 0
    el.scrollTop = target
    setWin({ top: el.scrollTop, height: el.clientHeight })
  }, [line, at, lines.length])
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWin({ top: el.scrollTop, height: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const first = Math.max(0, Math.floor(win.top / LH) - OVERSCAN)
  const last = Math.min(lines.length, Math.ceil((win.top + win.height) / LH) + OVERSCAN)
  return (
    <div
      ref={box}
      data-reader-code
      onScroll={(e) => setWin({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
      className="reader-code absolute inset-0 overflow-auto"
    >
      <div style={{ height: lines.length * LH + 16, position: 'relative', minWidth: 'max-content' }}>
        <div style={{ position: 'absolute', top: first * LH + 8, left: 0, right: 0 }}>
          {lines.slice(first, last).map((toks, i) => {
            const n = first + i + 1
            return (
              <div key={n} data-line={n} className={['rl', n === line || (line != null && end != null && n > line && n <= end) ? 'rl-hit' : ''].join(' ')} style={{ height: LH }}>
                <span className="rl-n" style={{ width: `${gutter + 2}ch` }}>
                  {n}
                </span>
                <span className="rl-t">
                  {toks.map((t, k) =>
                    t.c ? (
                      <span key={k} className={t.c}>
                        {t.t}
                      </span>
                    ) : (
                      t.t
                    )
                  )}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

const mdPlugins = { remarkPlugins: [remarkGfm], rehypePlugins: [[rehypeHighlight, { detect: false, ignoreMissing: true }]] as never }

/** Rendered Markdown. Relative links and pictures are files next to it: links open in the reader, pictures load through main. */
function MarkdownView({ s, path, text }: { s: Session; path: string; text: string }) {
  const dir = dirOf(path)
  return (
    <div className="absolute inset-0 overflow-auto px-5 py-4">
      <div className="chat-md max-w-[760px]">
        <Markdown
          {...mdPlugins}
          urlTransform={(u) => (hrefRef(u) || u.startsWith('#') ? u : defaultUrlTransform(u))}
          components={{
            a: ({ href, children }) => {
              const ref = hrefRef(href)
              if (!ref)
                return (
                  <a href={href} target="_blank" rel="noreferrer">
                    {children}
                  </a>
                )
              return (
                <a
                  href="#"
                  className="file-link"
                  onClick={(e) => {
                    e.preventDefault()
                    openFile(s.id, joinPath(dir, ref.path), ref.line)
                  }}
                >
                  {children}
                </a>
              )
            },
            img: ({ src, alt }) => <MdImage s={s} src={typeof src === 'string' ? src : ''} alt={alt ?? ''} dir={dir} />
          }}
        >
          {text}
        </Markdown>
      </div>
    </div>
  )
}

function MdImage({ s, src, alt, dir }: { s: Session; src: string; alt: string; dir: string }) {
  const remote = /^https?:/.test(src) || src.startsWith('data:')
  const { view } = useFile(s.id, remote || !src ? null : joinPath(dir, src.replace(/^file:\/\//, '')), null)
  const url = remote ? src : view?.kind === 'image' ? view.url : null
  return url ? <img src={url} alt={alt} className="max-w-full rounded-md" /> : <span className="text-fg-3">{alt}</span>
}

function ImageView({ url, size }: { url: string; size: number }) {
  const [dims, setDims] = useState<string | null>(null)
  return (
    <div className="reader-image absolute inset-0 flex flex-col overflow-auto">
      <div className="grid min-h-0 flex-1 place-items-center p-4">
        <img
          src={url}
          alt=""
          onLoad={(e) => setDims(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)}
          className="max-h-full max-w-full rounded-sm object-contain shadow-[var(--shadow-card)]"
        />
      </div>
      <div className="shrink-0 pb-2 text-center font-mono text-[11px] text-fg-3">
        {[dims, fileSize(size)].filter(Boolean).join(' · ')}
      </div>
    </div>
  )
}
