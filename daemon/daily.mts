// The Daily overview's data part (shared/daily.mts): yesterday's sessions, helpers, PRs and commits per project, and
// today's prompts, waiting and stuck sessions and open PRs. The boards' tickets come from the app. Nothing here
// runs a model; git runs once per repo and day.
import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { Session } from '../shared/protocol.ts'
import { membership, type Project } from '../shared/projects.mts'
import { inboxOf } from '../shared/manager.mts'
import {
  type Daily,
  type DailyCommit,
  type DailyPr,
  type DailySession,
  type DailyTicket,
  dayWindow,
  groupByProject,
  ticketsDone,
  ticketsOpen,
  turnsIn
} from '../shared/daily.mts'

function git(dir: string, args: string[]): Promise<string | null> {
  return new Promise((ok) => execFile('git', ['-C', dir, ...args], { timeout: 5000 }, (err, out) => ok(err ? null : out)))
}

export interface DailySource {
  list: () => Session[]
  transcriptPath: (s: Session) => string | null
}

const ref = (s: Session) => ({ id: s.id, name: s.name, key: s.key ?? null })
const prOf = (s: Session, did: DailyPr['did'] = null): DailyPr | null =>
  s.pr ? { session: s.id, sessionName: s.name, number: s.pr.number, url: s.pr.url, title: s.pr.title ?? null, state: s.pr.state, ci: s.pr.ci ?? null, did } : null
const inWindow = (iso: string | null | undefined, from: number, to: number): boolean => !!iso && Date.parse(iso) >= from && Date.parse(iso) < to

export class DailyData {
  /** Commits per repo and window: yesterday's do not change. */
  private commits = new Map<string, DailyCommit[]>()

  private readonly src: DailySource
  private readonly projects: () => Project[]
  private readonly now: () => number

  constructor(src: DailySource, projects: () => Project[], now: () => number) {
    this.src = src
    this.projects = projects
    this.now = now
  }

  /** The user's own commits in a repo (by its user.email), on any branch, in [from, to). */
  async commitsIn(repo: string, from: number, to: number): Promise<DailyCommit[]> {
    const k = `${repo}|${from}`
    const had = this.commits.get(k)
    if (had) return had
    const email = (await git(repo, ['config', 'user.email']))?.trim()
    const out = email ? await git(repo, ['log', '--all', '--no-merges', `--author=${email}`, `--since=@${Math.floor(from / 1000)}`, `--until=@${Math.floor(to / 1000) - 1}`, '--format=%h%x09%s']) : null
    const list = (out ?? '')
      .split('\n')
      .filter(Boolean)
      .map((l) => ({ repo: basename(repo), hash: l.slice(0, l.indexOf('\t')), subject: l.slice(l.indexOf('\t') + 1).slice(0, 160) }))
    // A repo git could not read is asked again next time.
    if (out !== null || !email) this.commits.set(k, list)
    return list
  }

  async build(tickets: DailyTicket[]): Promise<Omit<Daily, 'plan' | 'planState'>> {
    const now = this.now()
    const w = dayWindow(now)
    const all = this.src.list().filter((s) => !s.manager)
    const projects = this.projects()
    const member = membership(all, projects)
    const projectOf = (s: Session): string | null => member.get(s.id) ?? null

    // Yesterday: who got prompts, from the transcripts written since then.
    const worked: (DailySession & { project: string | null; helper: boolean; s: Session })[] = []
    for (const s of all) {
      if ((s.agent ?? 'claude') !== 'claude') continue
      const path = this.src.transcriptPath(s)
      if (!path) continue
      const st = await stat(path).catch(() => null)
      if (!st || st.mtimeMs < w.from) continue
      const t = turnsIn((await readFile(path, 'utf8').catch(() => '')).split('\n'), w.from, w.to)
      if (!t.turns && !t.last) continue
      worked.push({ ...ref(s), ...t, project: projectOf(s), helper: !!s.parent, s })
    }
    const prs: (DailyPr & { project: string | null })[] = []
    for (const s of all) {
      if (!s.pr) continue
      const did = inWindow(s.pr.mergedAt, w.from, w.to) ? 'merged' : inWindow(s.pr.createdAt, w.from, w.to) ? 'opened' : null
      if (did || worked.some((x) => x.id === s.id)) prs.push({ ...prOf(s, did)!, project: projectOf(s) })
    }
    // Commits: once per repo, under the project of the first session there.
    const repos = new Map<string, string | null>()
    for (const x of worked) {
      const repo = x.s.repo ?? x.s.dir
      if (!repos.has(repo)) repos.set(repo, x.project)
    }
    const commits: (DailyCommit & { project: string | null })[] = []
    for (const [repo, project] of repos) for (const c of await this.commitsIn(repo, w.from, w.to)) commits.push({ ...c, project })

    type Row = { project: string | null; kind: 'session' | 'helper' | 'pr' | 'commit'; v: unknown }
    const rows: Row[] = [
      ...worked.map((x) => ({ project: x.project, kind: x.helper ? ('helper' as const) : ('session' as const), v: { id: x.id, name: x.name, key: x.key, last: x.last, turns: x.turns } })),
      ...prs.map(({ project, ...p }) => ({ project, kind: 'pr' as const, v: p })),
      ...commits.map(({ project, ...c }) => ({ project, kind: 'commit' as const, v: c }))
    ]
    const groups = groupByProject(rows, projects).map((g) => ({
      project: g.project,
      name: g.name,
      sessions: g.items.filter((r) => r.kind === 'session').map((r) => r.v as DailySession),
      helpers: g.items.filter((r) => r.kind === 'helper').map((r) => r.v as DailySession),
      prs: g.items.filter((r) => r.kind === 'pr').map((r) => r.v as DailyPr),
      commits: g.items.filter((r) => r.kind === 'commit').map((r) => r.v as DailyCommit)
    }))

    return {
      day: w.day,
      builtAt: new Date(now).toISOString(),
      yesterday: { day: w.yesterday, groups, tickets: ticketsDone(tickets, w.from, w.to) },
      today: this.today(tickets)
    }
  }

  /** What waits on the user now: cheap (no files, no git), so every open shows it fresh. */
  today(tickets: DailyTicket[]): Daily['today'] {
    const live = this.src.list().filter((s) => !s.manager && !s.archived)
    const order = (a: Session, b: Session): number => Date.parse(b.statusAt ?? '') - Date.parse(a.statusAt ?? '') || 0
    return {
      inbox: inboxOf(live),
      waiting: live.filter((s) => s.running && !s.ask && !s.parent && s.status === 'waiting').sort(order).map(ref),
      prs: live.filter((s) => s.pr && (s.pr.state === 'open' || s.pr.state === 'draft')).map((s) => prOf(s)!),
      stuck: live.filter((s) => s.running && s.stuck).map((s) => ({ ...ref(s), text: s.stuck!.text })),
      tickets: ticketsOpen(tickets)
    }
  }
}
