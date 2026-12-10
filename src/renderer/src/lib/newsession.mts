// What the New session dialog sends and what it starts with: the start request from the form, the name it
// shows before anyone types one, the choices it remembers from the last start, and the folder list with each
// worktree under its repo. Pure, so node --test runs it.
import type { StartRequest } from '../../../../shared/protocol'
import type { Folder } from '../../../../shared/setup'
import type { AgentKind } from '../../../../shared/agent-kind.mts'
import type { Delegation } from '../../../../shared/orchestrator.mts'
import { firstPrompt, shortTitle } from './firstprompt.mts'

export interface Form {
  /** The folder picked; null: "No folder", the session runs in `noFolder`. */
  dir: string | null
  /** Where a session with "No folder" runs (Settings → Projects). */
  noFolder: string
  prompt: string
  images: string[]
  /** A complete ticket key, or '' for none. */
  key: string
  /** The ticket's title, for the branch name of its worktree. */
  title: string | null
  /** A name typed by hand; '' or null takes the one the dialog shows. */
  name: string | null
  /** With a ticket: work in the ticket's own worktree (only in a folder picked, never with "No folder"). */
  worktree: boolean
  agent: AgentKind
  /** Claude: alias and effort. */
  model: string
  effort: string
  /** agy: a slug from `agy models`, null for agy's own default. */
  agyModel: string | null
  account: string | null
  orchestrator: boolean
  maxHelpers: number
  /** An orchestrator's hand-off; null: config.json's. */
  delegation?: Delegation | null
}

/** The prompt a Claude session for a ticket gets when nothing is typed: the /ticket skill. agy has no skills. */
export const autoPrompt = (agent: AgentKind, key: string): string => (agent === 'claude' && key ? `/ticket ${key}` : '')

/**
 * What a session starts with: for a Claude session with a ticket, /ticket KEY with anything typed going along
 * as its words; a slash command typed by hand runs as it is. Otherwise what was typed.
 */
export function promptFor(agent: AgentKind, key: string, typed: string): string {
  const t = typed.trim()
  const auto = autoPrompt(agent, key)
  if (!auto || t.startsWith('/')) return t
  return t ? `${auto} ${t}` : auto
}

/** The name the session gets unless one is typed: the ticket key, else the first words of the prompt. */
export function autoName(prompt: string, key: string): string {
  if (key) return key
  const p = prompt.trim()
  return p && !p.startsWith('/') ? shortTitle(p) : ''
}

/** The start request, and what to type into the session once it is up (pictures go in that way). */
export function startRequest(f: Form): { req: StartRequest; send: { text: string; images: string[] } | null } {
  const claude = f.agent === 'claude'
  const first = firstPrompt(promptFor(f.agent, f.key, f.prompt), f.images)
  const typed = f.name?.trim() || undefined
  const req: StartRequest = {
    dir: f.dir ?? f.noFolder,
    agent: f.agent,
    prompt: first.prompt,
    // Left out, the daemon names the session after the key or the prompt, as the dialog showed it. With
    // pictures the prompt waits, so the dialog passes the name the prompt would have given, unless a key names it.
    name: typed ?? (f.key ? undefined : first.name),
    // That name is only the prompt's first words: the daemon may give the session a better title.
    autoName: !typed && !f.key && first.name ? true : undefined,
    ...(f.key ? { key: f.key, worktree: f.dir != null && f.worktree, title: f.title ?? undefined } : {}),
    ...(claude
      ? { model: f.model, effort: f.effort, ...(f.account ? { account: f.account } : {}) }
      : f.agyModel
        ? { model: f.agyModel }
        : {}),
    // Only Claude Code runs an orchestrator: agy has no appended prompt and no hooks that can block.
    ...(claude && f.orchestrator ? { kind: 'orchestrator' as const, maxHelpers: f.maxHelpers, ...(f.delegation ? { delegation: f.delegation } : {}) } : {})
  }
  for (const k of Object.keys(req) as (keyof StartRequest)[]) if (req[k] === undefined) delete req[k]
  return { req, send: first.send }
}

/** What the dialog keeps from the last start (localStorage). */
export interface Last {
  /** The folder of the last start; offered in the list, never picked by itself. */
  dir?: string
  agent?: AgentKind
  orchestrator?: boolean
  maxHelpers?: number
  delegation?: Delegation | null
  model?: string
  effort?: string
  /** The default model and effort (the account's, else the daemon config's) when `model` and `effort` were picked. */
  base?: { model: string; effort: string }
  /** The account they were picked for. */
  account?: string | null
  agyModel?: string | null
  /** The daemon config's agyModel when `agyModel` was picked. */
  agyBase?: string | null
}

export const LAST_KEY = 'larp.new-session'

export function parseLast(raw: string | null): Last {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Last) : {}
  } catch {
    return {}
  }
}

/** What to remember of a start. */
export function lastOf(f: Form, base: { model: string; effort: string }, agyBase: string | null): Last {
  return {
    dir: f.dir ?? undefined,
    agent: f.agent,
    orchestrator: f.orchestrator,
    maxHelpers: f.maxHelpers,
    delegation: f.delegation ?? null,
    model: f.model,
    effort: f.effort,
    base,
    account: f.account,
    agyModel: f.agyModel,
    agyBase
  }
}

/**
 * Model and effort for a start on `account`: the last ones if they were picked for that account and its default
 * (`startDefaults`, what Settings edits) has not changed since. Otherwise the account's default.
 */
export function modelFrom(last: Last, base: { model: string; effort: string }, account: string | null): { model: string; effort: string } {
  const same =
    last.base && last.base.model === base.model && last.base.effort === base.effort && (last.account === undefined || last.account === account)
  return same && last.model && last.effort ? { model: last.model, effort: last.effort } : { model: base.model, effort: base.effort }
}

/** The Antigravity model for a start: the last one, unless the config's agyModel changed since it was picked. */
export function agyModelFrom(last: Last, agyModel: string | null): string | null {
  return last.agyModel !== undefined && (last.agyBase ?? null) === agyModel ? last.agyModel : agyModel
}

/** The folders to offer: the last used one first if the scan did not find it (a plain folder picked by hand). */
export function foldersFrom(last: Last, found: Folder[]): Folder[] {
  return last.dir && !found.some((f) => f.dir === last.dir) ? [{ dir: last.dir, repo: null }, ...found] : found
}

/** A row of the folder menu: a worktree sits one level in, under its repo. */
export interface FolderRow {
  dir: string
  depth: 0 | 1
}

/**
 * The folder menu's rows. Each repo comes with its worktrees right below it, the group where its most recent
 * member is. A worktree whose repo is not listed stands on its own. At most `limit` groups.
 */
export function groupFolders(list: Folder[], limit = 14): FolderRow[] {
  const listed = new Set(list.map((f) => f.dir))
  const heads: string[] = []
  const kids = new Map<string, string[]>()
  for (const f of list) {
    const head = f.repo && f.repo !== f.dir && listed.has(f.repo) ? f.repo : f.dir
    if (!kids.has(head)) {
      heads.push(head)
      kids.set(head, [])
    }
    if (head !== f.dir && !kids.get(head)!.includes(f.dir)) kids.get(head)!.push(f.dir)
  }
  return heads.slice(0, limit).flatMap((h) => [{ dir: h, depth: 0 as const }, ...kids.get(h)!.map((dir) => ({ dir, depth: 1 as const }))])
}

/** The last agent if it is still installed, else Claude Code. */
export function agentFrom(last: Last, installed: AgentKind[]): AgentKind {
  return last.agent && installed.includes(last.agent) ? last.agent : 'claude'
}
