// Cards a session's agent puts into its chat with the LARP MCP tool show_in_panel: a file, a commit range, a web
// page or a background task, opened in the side panel by a click. The MCP server checks a call's arguments here,
// and the chat builds its card from the call as the transcript keeps it, so a card from before a restart still
// opens. Pure, no node: imports: the renderer loads it too.
import { backgroundId } from './background.mts'
import type { Session, TranscriptItem } from './protocol.ts'
import { APP_ID, OLD_ID } from './brand.mts'

export const PANEL_TOOL = 'show_in_panel'
/** The MCP server's name in the config the daemon hands the CLIs (daemon/daemon.mts, daemon/agy-cli.mts), and its
 * name before the rename, which transcripts from then still carry. */
const SERVERS: unknown[] = [APP_ID, OLD_ID]

export type PanelKind = 'file' | 'changes' | 'url' | 'task'
export const PANEL_KINDS: PanelKind[] = ['file', 'changes', 'url', 'task']

export type PanelTarget =
  /** `line` and `end`: 1-based, both included; `end` only with `line`. */
  | { kind: 'file'; path: string; line: number | null; end: number | null }
  /** `range` as the Changes range picker takes it; null: the working copy. `repo`: null for the session's own. */
  | { kind: 'changes'; range: string | null; repo: string | null }
  | { kind: 'url'; url: string }
  | { kind: 'task'; task: string }

export interface PanelShow {
  target: PanelTarget
  title: string | null
  note: string | null
}

export const TITLE_MAX = 80
export const NOTE_MAX = 200
const PATH_MAX = 4096
const RANGE_MAX = 200

type Args = Record<string, unknown>

const text = (a: Args, k: string): string | null => {
  const v = a[k]
  if (v == null || v === '') return null
  if (typeof v !== 'string') throw new Error(`${k} must be a string`)
  return v
}

/** One line of text: runs of whitespace become one space. */
function line(a: Args, k: string, max: number): string | null {
  const v = text(a, k)?.replace(/\s+/g, ' ').trim()
  if (!v) return null
  if (v.length > max) throw new Error(`${k} is longer than ${max} characters`)
  return v
}

/** A positive whole number; JSON from some CLIs brings it as a string of digits. */
function count(a: Args, k: string): number | null {
  const v = a[k]
  if (v == null || v === '') return null
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) throw new Error(`${k} must be a whole number from 1`)
  return n
}

/** The same guard src/main/vcs.mts puts on a typed range before any VCS sees it. */
export function checkRange(r: string): string {
  const t = r.trim()
  if (t.length > RANGE_MAX || t.startsWith('-') || /[\0-\x1f]/.test(t)) throw new Error(`range "${t.slice(0, 40)}" is not a revision or a range`)
  return t
}

/** An http or https address, as the browser tab will load it. */
export function checkUrl(u: string): string {
  let url: URL
  try {
    url = new URL(u.trim())
  } catch {
    throw new Error(`url "${u.slice(0, 80)}" is not an address`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('url: the side panel browser opens only http and https')
  return url.href
}

/** A show_in_panel call's arguments, checked and tidied. Throws with what is wrong, in words for the agent. */
export function panelArgs(a: Args): PanelShow {
  const kind = a.kind
  if (!PANEL_KINDS.includes(kind as PanelKind)) throw new Error(`kind must be one of ${PANEL_KINDS.join(', ')}`)
  const title = line(a, 'title', TITLE_MAX)
  const note = line(a, 'note', NOTE_MAX)
  const show = (target: PanelTarget): PanelShow => ({ target, title, note })
  switch (kind as PanelKind) {
    case 'file': {
      const path = text(a, 'path')?.trim()
      if (!path) throw new Error('file needs a path')
      if (path.length > PATH_MAX || path.includes('\0')) throw new Error('path is not a file path')
      const l = count(a, 'line')
      const end = count(a, 'end_line')
      if (end != null && l == null) throw new Error('end_line needs line')
      if (end != null && l != null && end < l) throw new Error('end_line comes before line')
      return show({ kind: 'file', path, line: l, end: end != null && end !== l ? end : null })
    }
    case 'changes': {
      const range = text(a, 'range')
      const repo = text(a, 'repo')?.trim() || null
      if (repo && (repo.length > PATH_MAX || repo.includes('\0'))) throw new Error('repo is not a folder path')
      return show({ kind: 'changes', range: range?.trim() ? checkRange(range) : null, repo })
    }
    case 'url': {
      const url = text(a, 'url')
      if (!url) throw new Error('url needs the address')
      return show({ kind: 'url', url: checkUrl(url) })
    }
    case 'task': {
      const task = text(a, 'task')?.trim()
      if (!task) throw new Error('task needs the task id')
      if (task.length > 100 || !/^[\w.:@-]+$/.test(task)) throw new Error(`task "${task.slice(0, 40)}" is not a task id`)
      return show({ kind: 'task', task })
    }
  }
}

// ---- The call in a transcript

/** A value agy may log JSON-encoded a second time ("\"larp\""). */
function unquote(v: unknown): unknown {
  if (typeof v !== 'string' || !/^\s*["{[]/.test(v)) return v
  try {
    return JSON.parse(v)
  } catch {
    return v
  }
}

/**
 * The arguments of a show_in_panel call, or null for any other call. Claude Code names the tool
 * `mcp__larp__show_in_panel`; agy logs every MCP call as `call_mcp_tool` with the server, the tool and the
 * arguments inside.
 */
export const panelCallArgs = (c: { tool: string; args: Args }): Args | null => mcpCallArgs(c, PANEL_TOOL)

/** The arguments of a call of one of the LARP MCP server's tools, from Claude Code or agy (see panelCallArgs). */
export function mcpCallArgs(c: { tool: string; args: Args }, tool: string): Args | null {
  if (SERVERS.some((s) => c.tool === `mcp__${s}__${tool}`)) return c.args
  if (c.tool !== 'call_mcp_tool' || !SERVERS.includes(unquote(c.args.ServerName)) || unquote(c.args.ToolName) !== tool) return null
  const a = unquote(c.args.Arguments)
  return a && typeof a === 'object' && !Array.isArray(a) ? (a as Args) : {}
}

export const isPanelCall = (c: { tool: string; args: Args }): boolean => panelCallArgs(c) != null

/** What the tool answered, as far as the card needs it: the target made absolute, a task's name. */
export interface PanelResult {
  card: PanelKind
  /** file: the path made absolute (not through symlinks, so the reader finds it among the chat's mentions). */
  path?: string
  /** changes: the repository's top folder, and whether it is the session's own. */
  repo?: string
  own?: boolean
  /** task: what it is (the command's description, the subagent's, the helper's name). */
  name?: string
}

function resultOf(text: string | undefined): PanelResult | null {
  if (!text) return null
  for (const t of [text, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) {
    try {
      const r = JSON.parse(t) as PanelResult
      if (r && typeof r === 'object' && PANEL_KINDS.includes(r.card)) return r
    } catch {
      /* next */
    }
  }
  return null
}

export interface PanelCardData {
  kind: PanelKind
  title: string
  subtitle: string
  /** The subtitle whole, for the tooltip, when the card shortens it. */
  detail: string
  note: string | null
  /** What a click opens: the target with what the tool resolved. */
  target: PanelTarget
  /** changes: false when the repository is not the session's own: Changes opens on `target.repo` then. */
  own: boolean
}

const base = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p

/** A long absolute path as its last three parts: the card has one line for it, the tooltip shows it whole. */
export const shortPath = (p: string): string => {
  const parts = p.split('/')
  return p.startsWith('/') && parts.length > 4 ? `…/${parts.slice(-3).join('/')}` : p
}

export const linesLabel = (l: number | null, end: number | null): string => (l == null ? '' : end != null ? `:${l}-${end}` : `:${l}`)

/** The host and path of an address, without the scheme and a bare trailing slash. */
function shortUrl(u: string): string {
  try {
    const x = new URL(u)
    const rest = `${x.pathname === '/' ? '' : x.pathname}${x.search}${x.hash}`
    return `${x.host}${rest}`
  } catch {
    return u
  }
}

/**
 * The card of a show_in_panel call: null when it is not one, when its arguments do not check out, or when the
 * tool refused it. A call still running gets its card from the arguments alone.
 */
export function panelCard(c: { tool: string; args: Args; result?: { ok: boolean; text: string } }): PanelCardData | null {
  const a = panelCallArgs(c)
  if (!a || c.result?.ok === false) return null
  let show: PanelShow
  try {
    show = panelArgs(a)
  } catch {
    return null
  }
  const r = resultOf(c.result?.text)
  const t = show.target
  const note = show.note
  switch (t.kind) {
    case 'file':
      return {
        kind: 'file',
        title: show.title ?? base(t.path),
        subtitle: `${shortPath(t.path)}${linesLabel(t.line, t.end)}`,
        detail: `${r?.path ?? t.path}${linesLabel(t.line, t.end)}`,
        note,
        target: { ...t, path: r?.path ?? t.path },
        own: true
      }
    case 'changes': {
      const repo = r?.repo ?? t.repo
      const subtitle = [t.range ?? 'Working copy', t.repo ? base(repo!) : null].filter(Boolean).join(' · ')
      return {
        kind: 'changes',
        title: show.title ?? 'Changes',
        subtitle,
        detail: repo ? `${subtitle.split(' · ')[0]} · ${repo}` : subtitle,
        note,
        target: { ...t, repo },
        own: r?.own ?? !t.repo
      }
    }
    case 'url':
      return { kind: 'url', title: show.title ?? new URL(t.url).host, subtitle: shortUrl(t.url), detail: t.url, note, target: t, own: true }
    case 'task':
      return { kind: 'task', title: show.title ?? 'Background task', subtitle: r?.name ?? t.task, detail: t.task, note, target: t, own: true }
  }
}

// ---- Tasks

/**
 * A task of the session by its id, with what to call it: a command or subagent it left running in the
 * background (the id its result named), a subagent by its call, or one of its helper sessions. Null when the
 * session has none by that id.
 */
export function findTask(id: string, items: TranscriptItem[], helpers: Pick<Session, 'id' | 'key' | 'name'>[] = []): { id: string; name: string } | null {
  const calls = new Map<string, Extract<TranscriptItem, { k: 'tool' }>>()
  const named = (t: Extract<TranscriptItem, { k: 'tool' }>): string => {
    const d = t.args.description
    return typeof d === 'string' && d.trim() ? d.trim() : `${t.tool} ${t.summary}`.trim()
  }
  for (const it of items) {
    if (it.k === 'tool') {
      calls.set(it.id, it)
      if (it.id === id && (it.tool === 'Agent' || it.tool === 'Task')) return { id, name: named(it) }
    } else if (it.k === 'result') {
      const t = calls.get(it.id)
      if (t && backgroundId(it, t.tool) === id) return { id, name: named(t) }
    } else if (it.k === 'agent' && (it.agentId === id || it.toolUseId === id)) return { id, name: it.description || it.type }
  }
  const h = helpers.find((x) => x.id === id || x.key === id)
  return h ? { id: h.id, name: h.name } : null
}

