// The vault side panel as data: which files it shows, frontmatter, the links in a note and how a link finds its
// file the way Obsidian does, and the shapes main and the renderer pass. Pure, so node --test runs it; main
// indexes the vault with it and the renderer resolves links with it. No node: imports.

/** What a vault file is to the panel. `plugin-drawing` is a `.excalidraw.md` file of the Obsidian Excalidraw plugin. */
export type VaultKind = 'note' | 'drawing' | 'plugin-drawing' | 'image'

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'])

/** The kind of a file by its name, or null for a file the panel does not list. */
export function vaultKind(path: string): VaultKind | null {
  const p = path.toLowerCase()
  if (p.endsWith('.excalidraw.md')) return 'plugin-drawing'
  if (p.endsWith('.md')) return 'note'
  if (p.endsWith('.excalidraw')) return 'drawing'
  const dot = p.lastIndexOf('.')
  return dot > 0 && IMAGE_EXT.has(p.slice(dot + 1)) ? 'image' : null
}

/** A dot-segment anywhere hides the path: `.obsidian`, `.git`, `.trash`, and the temp files of a save. */
export const isHidden = (rel: string): boolean => rel.split('/').some((s) => s.startsWith('.'))

/**
 * Whether `rel` may name a file in the vault: relative, `/`-separated, no empty, `.` or `..` segment, no dot
 * folder (so nothing is ever written into `.obsidian/`), no NUL or backslash. The real-path check in main comes
 * on top of this.
 */
export function validRel(rel: unknown): rel is string {
  if (typeof rel !== 'string' || !rel || rel.length > 1024) return false
  if (rel.startsWith('/') || /[\0\\]/.test(rel)) return false
  return rel.split('/').every((s) => s !== '' && !s.startsWith('.'))
}

/** A name typed for a new note or drawing, made safe: no path separators or characters Obsidian refuses in names. */
export function cleanName(name: string): string {
  return name
    .replace(/[\\/:*?"<>|#^[\]\0]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120)
}

/** One file or folder of the vault as main lists it. Paths are relative to the vault, `/`-separated. */
export interface VaultEntry {
  path: string
  kind: VaultKind
  mtime: number
  size: number
}

export interface VaultList {
  /** The vault folder as configured, for display. */
  root: string
  files: VaultEntry[]
  /** Every folder, including empty ones. */
  dirs: string[]
  /** The walk stopped at the file limit. */
  truncated: boolean
}

export type VaultFile =
  | { kind: 'text'; path: string; text: string; mtime: number }
  | { kind: 'image'; path: string; url: string; mtime: number }
  | { kind: 'missing' | 'refused' | 'too-large'; path: string; reason: string }

export type VaultSave =
  | { ok: true; mtime: number }
  /** The file changed on disk since `base`: its text now (null when it was deleted). */
  | { ok: false; conflict: true; mtime: number | null; text: string | null }

export interface VaultBacklink {
  path: string
  /** The line the link is on, trimmed. */
  line: string
}

export interface VaultHit {
  path: string
  /** Name hits: the matched characters. */
  at?: number[]
  /** Text hits: the line around the first match, and where the match sits in it. */
  snippet?: string
  start?: number
  end?: number
}

export interface VaultSearch {
  names: VaultHit[]
  text: VaultHit[]
  /** Notes whose text matched, before the limit. */
  textTotal: number
}

/** The vault as the preload hands it to the renderer (`window.vault`). */
export interface VaultApi {
  /** The configured folder, or null when none is set (then the panel does not exist). */
  root(): Promise<string | null>
  /** Set or clear the folder; main answers with the stored value or throws why it refused. */
  setRoot(path: string | null): Promise<string | null>
  pickRoot(): Promise<string | null>
  list(): Promise<VaultList>
  read(path: string): Promise<VaultFile>
  /** Save atomically. `base` is the mtime the text was loaded at; null overwrites whatever is there. */
  write(path: string, text: string, base: number | null): Promise<VaultSave>
  /** A new note or drawing in `dir` ('' is the vault's top); answers with its path. */
  create(dir: string, name: string, kind: 'note' | 'drawing'): Promise<string>
  backlinks(path: string): Promise<VaultBacklink[]>
  search(query: string): Promise<VaultSearch>
  /** Open the file in Obsidian (obsidian://open?path=…). */
  obsidian(path: string): Promise<void>
  onRoot(cb: (root: string | null) => void): () => void
  /** Files that changed on disk (added, changed or removed), as vault paths. */
  onChanged(cb: (paths: string[]) => void): () => void
}

// ---- Frontmatter

export interface Prop {
  key: string
  value: string | string[]
}

const unquote = (v: string): string => {
  const t = v.trim()
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) return t.slice(1, -1)
  return t
}

const inlineList = (v: string): string[] | null => {
  const t = v.trim()
  if (!t.startsWith('[') || !t.endsWith(']')) return null
  const inner = t.slice(1, -1).trim()
  return inner ? inner.split(',').map(unquote).filter(Boolean) : []
}

/**
 * A note's YAML frontmatter as a property list, and the body after it. Frontmatter is a `---` line at the very
 * top and the next `---` line. The flat YAML Obsidian writes is read: `key: value`, quoted values, `[a, b]` and
 * `- item` lists. A nested block is kept as its text. Without frontmatter, `props` is null.
 */
export function splitFrontmatter(text: string): { props: Prop[] | null; body: string; bodyLine: number } {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!m) return { props: null, body: text, bodyLine: 1 }
  const props: Prop[] = []
  let cur: Prop | null = null
  for (const raw of m[1].split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const item = /^\s+-\s*(.*)$/.exec(raw) ?? (cur && Array.isArray(cur.value) ? /^-\s+(.*)$/.exec(raw) : null)
    if (item && cur) {
      const v = unquote(item[1])
      cur.value = Array.isArray(cur.value) ? [...cur.value, v] : cur.value ? [cur.value, v] : [v]
      continue
    }
    if (/^\s/.test(raw) && cur) {
      // A nested map or a folded string: kept as text under its key.
      const v = raw.trim()
      cur.value = typeof cur.value === 'string' ? (cur.value ? `${cur.value} ${v}` : v) : [...cur.value, v]
      continue
    }
    const kv = /^([^:]+):(.*)$/.exec(raw)
    if (!kv) continue
    const key = kv[1].trim()
    const v = kv[2].trim()
    cur = { key, value: inlineList(v) ?? (v === '' ? [] : unquote(v)) }
    props.push(cur)
  }
  // A key with nothing under it is an empty value, not an empty list.
  for (const p of props) if (Array.isArray(p.value) && p.value.length === 0) p.value = ''
  return { props, body: text.slice(m[0].length), bodyLine: m[0].split('\n').length }
}

// ---- Links

export interface WikiLink {
  /** The file part: `note`, `folder/note`, `image.png`; '' for a link to a heading of the same note. */
  target: string
  /** After `#`: a heading (or `^block`). */
  heading: string | null
  alias: string | null
  embed: boolean
}

/** `note#Heading|alias` as its parts (the text between `[[` and `]]`). */
export function parseWikilink(inner: string, embed = false): WikiLink {
  const bar = inner.indexOf('|')
  const alias = bar >= 0 ? inner.slice(bar + 1).trim() : null
  const ref = bar >= 0 ? inner.slice(0, bar) : inner
  const hash = ref.indexOf('#')
  return {
    target: (hash >= 0 ? ref.slice(0, hash) : ref).trim(),
    heading: hash >= 0 ? ref.slice(hash + 1).trim() || null : null,
    alias: alias || null,
    embed
  }
}

export const WIKILINK = /(!?)\[\[([^\]\n]+?)\]\]/g

/** The text with fenced code blocks and inline code blanked out (same length), so links inside them do not count. */
export function withoutCode(text: string): string {
  const blank = (s: string): string => s.replace(/[^\n]/g, ' ')
  return text
    .replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\2[^\n]*|$)/gm, blank)
    .replace(/(`+)[^`\n][\s\S]*?\1/g, (m) => (m.includes('\n\n') ? m : blank(m)))
}

export interface FoundLink {
  /** As written: the wikilink's file part, or a Markdown link's decoded path. */
  target: string
  kind: 'wiki' | 'embed' | 'md'
  /** The line the link is on, 0-based in the text given. */
  line: number
}

const EXTERNAL = /^[a-z][a-z0-9+.-]*:/i

/** Every link to another vault file in a note: wikilinks, embeds and relative Markdown links, outside code. */
export function findLinks(text: string): FoundLink[] {
  const t = withoutCode(text)
  const out: FoundLink[] = []
  const lineAt = lineIndex(t)
  for (const m of t.matchAll(WIKILINK)) {
    const l = parseWikilink(m[2], m[1] === '!')
    if (l.target) out.push({ target: l.target, kind: l.embed ? 'embed' : 'wiki', line: lineAt(m.index) })
  }
  for (const m of t.matchAll(/!?\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    const href = m[1]
    if (EXTERNAL.test(href) || href.startsWith('#')) continue
    let path = href.split('#')[0]
    try {
      path = decodeURIComponent(path)
    } catch {
      /* keep it as written */
    }
    if (path) out.push({ target: path, kind: 'md', line: lineAt(m.index) })
  }
  return out
}

function lineIndex(text: string): (at: number) => number {
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1)
  return (at) => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] <= at) lo = mid
      else hi = mid - 1
    }
    return lo
  }
}

// ---- Resolving a link to a file

/** The key a file is found by: its path in lower case, without a trailing `.md` (`a/B.md` → `a/b`). */
const keyOf = (path: string): string => path.toLowerCase().replace(/\.md$/, '')
const baseOf = (key: string): string => key.slice(key.lastIndexOf('/') + 1)
const dirOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

export interface LinkIndex {
  byKey: Map<string, string>
  byName: Map<string, string[]>
}

/** The vault's files, indexed for link resolution. */
export function linkIndex(paths: Iterable<string>): LinkIndex {
  const byKey = new Map<string, string>()
  const byName = new Map<string, string[]>()
  for (const p of paths) {
    const k = keyOf(p)
    if (!byKey.has(k)) byKey.set(k, p)
    const n = baseOf(k)
    const list = byName.get(n)
    if (list) list.push(p)
    else byName.set(n, [p])
  }
  // Shortest path first: fewer folders, then fewer characters, then by name.
  for (const list of byName.values())
    list.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
  return { byKey, byName }
}

/** The link index of a file list, built once per list object however many views show it. */
const indexes = new WeakMap<VaultList, LinkIndex>()
export function linkIndexOf(l: VaultList): LinkIndex {
  let ix = indexes.get(l)
  if (!ix) indexes.set(l, (ix = linkIndex(l.files.map((f) => f.path))))
  return ix
}

/** `a/b/../c` → `a/c`; null when it climbs out of the vault. */
function normalizeRel(path: string): string | null {
  const out: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!out.length) return null
      out.pop()
    } else out.push(part)
  }
  return out.join('/')
}

/**
 * The file a link points to, as Obsidian finds it, or null when it is unresolved. In order: the path as written
 * from the vault's top, then from the linking note's folder, then any file of that name anywhere in the vault,
 * where the shortest path wins. A link with folders (`b/note`) only matches files whose path ends in them.
 * Matching ignores case, and `.md` may be left out. An empty target is the note itself (`[[#Heading]]`).
 */
export function resolveLink(target: string, from: string, index: LinkIndex): string | null {
  const raw = target.trim().replace(/^\/+/, '')
  if (!raw) return from
  const t = keyOf(raw)
  const exact = index.byKey.get(t)
  if (exact) return exact
  const rel = normalizeRel(`${dirOf(from)}/${raw}`)
  if (rel) {
    const hit = index.byKey.get(keyOf(rel))
    if (hit) return hit
  }
  const list = index.byName.get(baseOf(t))
  if (!list) return null
  if (!t.includes('/')) return list[0]
  return list.find((p) => keyOf(p).endsWith(`/${t}`)) ?? null
}

/** The name a note shows: its file name without `.md`. */
export const noteTitle = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return name.replace(/\.md$/i, '')
}

/** A slug for a heading, to find it in the rendered note (`## Next steps` → `next-steps`). */
export const headingSlug = (text: string): string =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')

// ---- Search

/** The words of a query, in lower case. */
export const queryTerms = (q: string): string[] => [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))]

/**
 * A text hit: every term is in the note (in lower case `lower`). The snippet is the line of the first term's
 * first match, cut to about 160 characters around it.
 */
export function textHit(path: string, text: string, lower: string, terms: string[]): VaultHit | null {
  if (!terms.length) return null
  let first = -1
  for (const t of terms) {
    const i = lower.indexOf(t)
    if (i < 0) return null
    if (first < 0 || i < first) first = i
  }
  const ls = lower.lastIndexOf('\n', first) + 1
  const le = lower.indexOf('\n', first)
  const lineEnd = le < 0 ? text.length : le
  const from = Math.max(ls, first - 60)
  const to = Math.min(lineEnd, first + 100)
  const term = terms.find((t) => lower.startsWith(t, first)) ?? terms[0]
  const pre = from > ls ? '…' : ''
  const snippet = pre + text.slice(from, to).replace(/\t/g, ' ') + (to < lineEnd ? '…' : '')
  return { path, snippet, start: pre.length + first - from, end: pre.length + first - from + term.length }
}

/** A new drawing as Excalidraw saves one. */
export const EMPTY_DRAWING = `${JSON.stringify(
  { type: 'excalidraw', version: 2, source: 'larp', elements: [], appState: { gridSize: null, viewBackgroundColor: '#ffffff' }, files: {} },
  null,
  2
)}\n`
