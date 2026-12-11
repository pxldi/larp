// The manager's tools as the LARP MCP server offers them (shared/manager.mts): only to the manager session, and the
// manager gets no others but a few read tools every session has. Descriptions stay short: each word is paid for in
// every turn of the manager. The daemon checks and does everything (daemon/manager.mts, /manager routes).
import { PREFIX as QUEST } from './quest-mcp.mts'
import { PROPOSAL_ACTIONS } from '../shared/manager.mts'
import { MANAGER_VERBS } from '../shared/manager-auto.mts'
import type { ModelStats } from '../shared/model-choice.mts'

type Tool = { name: string; description: string; inputSchema: { type: string; required?: string[]; properties: Record<string, unknown> } }
type Api = <T>(method: string, path: string, body?: unknown) => Promise<T>

const s = (description?: string) => (description ? { type: 'string', description } : { type: 'string' })

export const MANAGER_TOOLS: Tool[] = [
  {
    name: 'inbox',
    description: 'Every question and permission prompt in LARP that waits for the user, oldest first: session, title, what it asks. The user answers them; you never do.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'session_facts',
    description: "What LARP sees of one session's work now: branch, last commit, commits ahead/behind, uncommitted files, PR state, CI checks (passed, failed, pending, failing names), mergeable. Runs git and gh: use it when a brief or a decision needs it.",
    inputSchema: { type: 'object', required: ['session'], properties: { session: s('Id or key.') } }
  },
  {
    name: 'notes',
    description: 'Your own notes file (Markdown). Without text: read it. With text: replace it whole. Keep it short.',
    inputSchema: { type: 'object', properties: { text: s('The whole new content.') } }
  },
  {
    name: 'propose',
    description:
      'Put a card in front of the user; nothing happens until they click it. start: a new session (title, brief = its complete first prompt, dir or project; ticket links a board ticket and its worktree). message: text typed into a session. archive: put away a finished session. open: a session worth a look. soul: an edit of the user’s soul file (old = its exact text to replace, empty to add; text; why). automode: switch a session to Claude Code’s auto permission mode. group: sort a project’s sessions into topic groups (project; groups = [{name, sessions: ids}], an existing group’s name fills it; why). Never for answering a prompt.',
    inputSchema: {
      type: 'object',
      required: ['action', 'title'],
      properties: {
        action: { type: 'string', enum: PROPOSAL_ACTIONS },
        title: s('One line the card shows.'),
        session: s('message, archive, open: its id or key.'),
        text: s('message: what to type. soul: the new text.'),
        brief: s('start: the first prompt.'),
        dir: s('start: absolute or ~/ folder.'),
        project: s('start: a project id or name (its first folder when no dir).'),
        ticket: s('start: a ticket key like ACME-12.'),
        old: s('soul: exact text it replaces.'),
        why: s('soul: what showed the preference. group: what each group shares.'),
        groups: { type: 'array', items: { type: 'object', properties: { name: s(), sessions: { type: 'array', items: s() } } }, description: 'group: the groups.' }
      }
    }
  },
  {
    name: 'act',
    description:
      'Auto level only, within the switches the user turned on: answer (a waiting question: session, ask = its ask id, choice or text), nudge (short text to a quiet or stuck session), pause (a session on an account that runs out soon; resumed after the reset), summary (text: 2-3 lines for a review-queue card; only the user accepts or rejects). Always why. Anything else is refused. Unsure: propose.',
    inputSchema: {
      type: 'object',
      required: ['action', 'session', 'why'],
      properties: {
        action: { type: 'string', enum: [...MANAGER_VERBS] },
        session: s('Id or key.'),
        ask: s('answer: the ask id from the update.'),
        choice: s('answer: the option, by label or number.'),
        text: s('answer: typed answer; nudge: the message; summary: the card text.'),
        why: s('What makes it clear.')
      }
    }
  },
  {
    name: 'costs',
    description: 'Estimated spend per project and day from transcript token counts, at API list prices (not what a subscription pays). Also models: per model in the last 7 days, picked sessions that finished, needed a stronger model or were given up.',
    inputSchema: { type: 'object', properties: { days: { type: 'number', description: '1 to 31, default 7.' } } }
  }
]
export const MANAGER_TOOL_NAMES = MANAGER_TOOLS.map((t) => t.name)

/** What the manager gets: read tools every session has, its own, and notify (the one session tool it may use). */
export const MANAGER_NAMES = ['sessions', 'read_session', 'projects', 'usage', ...MANAGER_TOOL_NAMES, 'notify']

/** QUEST's tools the manager may use: only the ones that read (by their own hint, or by name). */
export function questReadOnly(t: { name: string; annotations?: { readOnlyHint?: boolean } }): boolean {
  if (!t.name.startsWith(QUEST)) return false
  if (t.annotations?.readOnlyHint === true) return true
  return /^(boards|board|card|cards|search|get_[\w]+|list_[\w]+|read_[\w]+)$/.test(t.name.slice(QUEST.length))
}

/** One call of a manager tool: the daemon checks that the caller is the manager. */
export async function managerCall(api: Api, name: string, a: Record<string, unknown>): Promise<unknown> {
  const str = (k: string): string => (typeof a[k] === 'string' ? (a[k] as string).trim() : '')
  switch (name) {
    case 'inbox': {
      const list = await api<{ id: string; name: string; title: string; detail: string | null; from: string | null; at: string | null }[]>('GET', '/manager/inbox')
      return list.length
        ? { waiting: list.length, items: list.map((x) => ({ session: x.id, name: x.name, asks: [x.title, x.detail].filter(Boolean).join(' · '), ...(x.from ? { from: x.from } : {}), since: x.at })) }
        : { waiting: 0 }
    }
    case 'session_facts':
      return api('GET', `/manager/facts/${encodeURIComponent(str('session'))}`)
    case 'notes':
      return typeof a.text === 'string' ? api('PUT', '/manager/notes', { text: a.text }) : api('GET', '/manager/notes')
    case 'costs': {
      const days = typeof a.days === 'number' ? a.days : 7
      const c = await api<{ days: string[]; projects: { name: string; days: Record<string, { tokens: number; usd: number; unpriced: number }>; budget: number | null }[] }>('GET', `/manager/costs/${days}`)
      const r2 = (n: number): number => Math.round(n * 100) / 100
      // Auto model choice (shared/model-choice.mts); a daemon from before it has no /models.
      const models = await api<ModelStats>('GET', '/models').catch(() => null)
      return {
        note: 'Estimate at API list prices.',
        ...(models?.records
          ? {
              models: models.recent.map((m) => ({ model: m.model, sessions: m.sessions, finished: m.done, escalated: m.escalated, givenUp: m.abandoned, ...(m.usd != null ? { usd: m.usd } : {}) })),
              byLabel: models.labels.slice(0, 8).map((l) => ({ label: l.label, sessions: l.runs, worked: l.worked, ...(l.avgUsd != null ? { avgUsd: r2(l.avgUsd) } : {}) }))
            }
          : {}),
        projects: c.projects.map((p) => ({
          project: p.name,
          ...(p.budget ? { budgetPerDay: p.budget } : {}),
          days: Object.fromEntries(c.days.filter((d) => p.days[d]).map((d) => [d, { usd: r2(p.days[d].usd), tokens: p.days[d].tokens }]))
        }))
      }
    }
    case 'act':
      return api('POST', '/manager/act', a)
    case 'propose': {
      const p = await api<{ id: string; action: string; applied?: string }>('POST', '/manager/propose', a)
      if (p.applied) return { applied: p.applied, note: 'Done at the Auto level; the user sees it with Undo.' }
      return { proposed: p.id, action: p.action, note: 'The user sees a card. Nothing happens until they click it.' }
    }
  }
  throw new Error(`unknown tool ${name}`)
}
