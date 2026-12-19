// Choose a model before a session starts and offer a stronger model after repeated failures or a request.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Account } from '../shared/accounts.mts'
import { type AgentKind, agentOf, isAgentKind } from '../shared/agent-kind.mts'
import {
  asksStronger,
  type Available,
  briefOf,
  choiceText,
  type Escalation,
  escalationDue,
  handoffBrief,
  historyLines,
  type ModelChoiceConfig,
  type ModelPick,
  type ModelRecord,
  modelName,
  nextTier,
  outcomeOf,
  parseRecords,
  RECORDS_MAX,
  resolveTier,
  type RepoSignals,
  type Tier
} from '../shared/model-choice.mts'
import type { Question } from '../shared/clarify.mts'
import type { CheckResult, DaemonEvent, Session, StartRequest, TranscriptItem } from '../shared/protocol.ts'
import { classify as runClassify, type ClassifyCall, type ClassifyResult, repoSignals, researchIndex } from './classify.mts'
import type { Sessions } from './sessions.mts'
import { follow } from './transcript.mts'

export interface ModelChoiceHost {
  sessions: Sessions
  config: () => Promise<ModelChoiceConfig>
  /** Whether agy is installed and its models; answers fast (a slow `agy models` counts as not known). */
  available: () => Promise<Available>
  accounts: () => Promise<Account[]>
  /** The config dir an account's sessions run with (null: ~/.claude). */
  configDirOf: (a: Account) => string | null
  /** The first signed-in account's config dir, for a pick when the start names none. */
  signedIn: (accounts: Account[]) => string | null | undefined
  claude: string
  /** Where the history and the classifier's empty folder live. */
  dir: string
  classify?: (c: ClassifyCall) => Promise<ClassifyResult>
  signals?: (dir: string) => Promise<RepoSignals | null>
  /** The folder's research notes (paths); default researchIndex. */
  notes?: (dir: string) => Promise<string[]>
  timeoutMs?: number
  now?: () => number
  /** Gap between two slash commands typed in a row (the first one's Enter comes 80 ms after its text). */
  typeGapMs?: number
}

/** Transcript items older than this are history read again (a resume), not news. */
const FRESH_MS = 2 * 60_000
/** How long a check's pick waits for its start: time to answer the questions, or for a lead to ask its user. */
export const CHECK_MS = 30 * 60_000

type RepeatedError = { text: string; n: number }

function stepErrors(run: RepeatedError | null, items: TranscriptItem[], fresh: (at: string) => boolean): RepeatedError | null {
  let repeated = run
  for (const item of items) {
    if (item.k !== 'result' || !fresh(item.at)) continue
    if (item.ok) {
      repeated = null
      continue
    }
    const text = item.text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, '').replace(/\s+/g, ' ').trim().slice(0, 200)
    repeated = { text, n: repeated?.text === text ? repeated.n + 1 : 1 }
  }
  return repeated
}

type Checked = { pick: ModelPick; questions: Question[]; notes: string[]; at: number; parent: string | null; dir: string; prompt: string }

export class ModelChoice {
  private readonly h: ModelChoiceHost
  private readonly now: () => number
  private records: ModelRecord[] = []
  private saving: Promise<void> = Promise.resolve()
  /** Per session: the failure it repeats, and whether its user or lead asked for a stronger model. */
  private runs = new Map<string, { errors: RepeatedError | null; asked: boolean }>()
  /** What each session was at its last event: archived, working, a copy for a removal. */
  private seen = new Map<string, { archived: boolean; working: boolean; copy: Session }>()
  private timers = new Set<NodeJS.Timeout>()
  private busy = new Set<string>()
  /** A Claude Code switch waiting for the session's turn to end (observe): the restart on the new model. */
  private held = new Map<string, () => void>()
  /** Checks made before a start, by id (check). */
  private checks = new Map<string, Checked>()

  constructor(h: ModelChoiceHost) {
    this.h = h
    this.now = h.now ?? Date.now
  }

  private get file(): string {
    return join(this.h.dir, 'history.json')
  }

  async load(): Promise<void> {
    this.records = parseRecords(JSON.parse(await readFile(this.file, 'utf8').catch(() => 'null')))
    for (const s of this.h.sessions.list()) {
      this.seen.set(s.id, this.snap(s))
      // A switch that waited for a turn end when the daemon went down still waits.
      if (s.escalation?.state === 'done' && s.escalation.queued) this.held.set(s.id, () => void this.restartOn(s))
    }
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
    this.held.clear()
  }

  private save(): void {
    const text = JSON.stringify(this.records, null, 1)
    this.saving = this.saving
      .then(async () => {
        await mkdir(this.h.dir, { recursive: true })
        await writeFile(`${this.file}.tmp`, text)
        await rename(`${this.file}.tmp`, this.file)
      })
      .catch((e: Error) => console.error(`larp: models: ${e.message}`))
  }

  // ---- The pick

  /**
   * The tier, agent, model and effort for a start that asked for Auto. `agent`: the start names its agent (kept).
   * Never throws: no brief, a failed or slow call, a broken answer all give the standard tier. A start that was
   * checked before (check) takes that call's pick, so one start never pays for two calls.
   */
  async pick(req: StartRequest & { dir: string }, parent?: Session): Promise<ModelPick> {
    const done = this.checkedFor(req)
    if (done) return done.pick
    return (await this.run(req, parent)).pick
  }

  /** The one classifier call: the pick, what the brief leaves open, and the research notes it named. */
  private async run(req: StartRequest & { dir: string }, parent?: Session): Promise<{ pick: ModelPick; questions: Question[]; notes: string[] }> {
    const cfg = await this.h.config()
    const forced: AgentKind | null = isAgentKind(req.agent) ? req.agent : null
    const brief = briefOf(req)
    const [avail, accounts] = await Promise.all([this.h.available().catch((): Available => ({ agy: false, agyModels: [] })), this.h.accounts().catch(() => [] as Account[])])
    let tier: Tier = 'standard'
    let label = 'other'
    let reason = 'no brief to judge, so the standard tier'
    let by: ModelPick['by'] = 'fallback'
    let questions: Question[] = []
    let notes: string[] = []
    if (brief) {
      const named = req.account ? accounts.find((a) => a.id === req.account) : undefined
      const configDir = named ? this.h.configDirOf(named) : parent && agentOf(parent) === 'claude' ? (parent.configDir ?? null) : (this.h.signedIn(accounts) ?? null)
      const [signals, index] = await Promise.all([
        (this.h.signals ?? repoSignals)(req.dir).catch(() => null),
        (this.h.notes ?? researchIndex)(req.dir).catch(() => [] as string[])
      ])
      const r = await (this.h.classify ?? runClassify)({
        claude: this.h.claude,
        configDir,
        brief,
        signals,
        history: historyLines(this.records),
        ...(index.length ? { notes: index } : {}),
        cwd: join(this.h.dir, 'classify'),
        timeoutMs: this.h.timeoutMs
      }).catch((): ClassifyResult => ({ result: null }))
      if (r.result) {
        ;({ tier, label, reason } = r.result)
        questions = r.result.questions ?? []
        notes = (r.result.notes ?? []).filter((n) => index.includes(n))
        by = 'classifier'
      } else reason = 'the classifier gave no answer, so the standard tier'
    }
    const c = resolveTier(tier, cfg, avail, forced, !!req.parent || !!parent)
    const pick: ModelPick = {
      tier,
      label,
      reason,
      agent: c.agent,
      model: c.model,
      effort: c.effort,
      by,
      at: new Date(this.now()).toISOString(),
      note: c.note,
      ...(notes.length ? { notes } : {})
    }
    return { pick, questions, notes }
  }

  // ---- The check before a start (shared/clarify.mts)

  /**
   * Read a brief before its session starts: what it leaves open and the notes to read first. The call's pick is
   * kept for CHECK_MS, so the start that follows (with `checked`, or a lead's second start_helper with the same
   * brief and the answers under it) takes it instead of calling again.
   */
  async check(req: StartRequest & { dir: string }, parent?: Session): Promise<CheckResult> {
    const r = await this.run(req, parent)
    const id = `c${randomUUID().replace(/-/g, '').slice(0, 12)}`
    const now = this.now()
    for (const [k, v] of this.checks) if (now - v.at > CHECK_MS) this.checks.delete(k)
    this.checks.set(id, { ...r, at: now, parent: parent?.id ?? null, dir: req.dir, prompt: (req.prompt ?? '').trim() })
    return { id, questions: r.questions, notes: r.notes, pick: r.pick }
  }

  /** What a check found for this start: by its id, or for a helper by its lead, folder and the brief it begins with. */
  checkedFor(req: StartRequest & { dir: string }): { pick: ModelPick; notes: string[] } | null {
    const now = this.now()
    const fresh = (c: Checked | undefined): c is Checked => !!c && now - c.at <= CHECK_MS
    const byId = req.checked ? this.checks.get(req.checked) : undefined
    if (fresh(byId)) return byId
    if (!req.parent) return null
    const prompt = (req.prompt ?? '').trim()
    const found = [...this.checks.values()].reverse().find((c) => fresh(c) && c.parent === req.parent && c.dir === req.dir && !!c.prompt && prompt.startsWith(c.prompt))
    return found ?? null
  }

  // ---- Escalation

  /** A running session's transcript items: a failure it repeats, a request for a stronger model. */
  items(s: Session, items: TranscriptItem[]): void {
    if (!s.pick || !items.length) return
    const now = this.now()
    const fresh = (at: string): boolean => now - Date.parse(at) < FRESH_MS
    const was = this.runs.get(s.id) ?? { errors: null, asked: false }
    const errors = stepErrors(was.errors, items, fresh)
    const asked = was.asked || items.some((i) => i.k === 'user' && fresh(i.at) && asksStronger(i.text))
    this.runs.set(s.id, { errors, asked })
    if (asked !== was.asked || (errors?.n ?? 0) !== (was.errors?.n ?? 0)) void this.consider(s)
  }

  /** Release queued switches and record the outcome when a session leaves. */
  observe(e: DaemonEvent): void {
    if (e.type === 'removed') {
      const last = this.seen.get(e.id)
      this.seen.delete(e.id)
      this.runs.delete(e.id)
      this.held.delete(e.id)
      if (last && !last.archived) void this.record(last.copy, last.working)
      return
    }
    if (e.type !== 'session') return
    const s = e.session
    const prev = this.seen.get(s.id)
    const now = this.snap(s)
    this.seen.set(s.id, now)
    if (s.archived && prev && !prev.archived) void this.record(s, prev.working)
    if (this.held.has(s.id)) this.release(s)
  }

  private snap(s: Session): { archived: boolean; working: boolean; copy: Session } {
    return { archived: !!s.archived, working: s.running && s.status === 'working', copy: { ...s } }
  }

  /** What an escalation of this session would switch to. */
  async target(s: Session, kind: Escalation['kind'], why: string): Promise<Escalation | null> {
    const to = s.pick ? nextTier(s.pick.tier) : null
    if (!s.pick || !to) return null
    const c = resolveTier(to, await this.h.config(), await this.h.available().catch(() => ({ agy: false, agyModels: [] })), null, !!s.parent)
    return {
      state: 'proposed',
      kind,
      why,
      from: s.pick.tier,
      to,
      agent: c.agent,
      model: c.model,
      effort: c.effort,
      how: c.agent === agentOf(s) ? 'switch' : 'fresh',
      at: new Date(this.now()).toISOString()
    }
  }

  /** Offer the session an escalation when one is due. */
  async consider(s: Session): Promise<void> {
    if (this.busy.has(s.id)) return
    const run = this.runs.get(s.id)
    const due = escalationDue(s, { errors: run?.errors?.n ?? 0, errorText: run?.errors?.text ?? null, asked: !!run?.asked })
    if (!due) return
    this.busy.add(s.id)
    try {
      const cfg = await this.h.config()
      const e = await this.target(s, due.kind, due.why)
      if (!e || !this.h.sessions.list().includes(s)) return
      // Asked for: the request is used up, a later one asks again.
      if (run) run.asked = false
      if (!cfg.escalate && due.kind !== 'asked') return
      s.escalation = e
      this.changed(s)
    } finally {
      this.busy.delete(s.id)
    }
  }

  private changed(s: Session): void {
    // Through update, so it is saved and sent like any session change.
    this.h.sessions.update(s, {})
  }

  /** Type slash commands one after the other (agy): each gets its Enter before the next is typed. A session that
   * just started holds typed text back, and two held lines would land on one prompt line, so the first waits. */
  private type(s: Session, lines: string[]): void {
    const gap = this.h.typeGapMs ?? 700
    const first = this.h.sessions.settleLeft(s)
    lines.forEach((line, n) => {
      const t = setTimeout(() => {
        this.timers.delete(t)
        if (s.running) this.h.sessions.say(s, line, { unlessAsking: true })
      }, first + gap * n)
      this.timers.add(t)
    })
  }

  /** Whether a restart now would cut work off: a turn running, or background agents or helpers it waits on. */
  private busyNow(s: Session): boolean {
    return s.status === 'working' || (s.agents ?? 0) > 0 || !!s.waitsOn
  }

  /** Wait for active work before restarting the session. */
  private later(s: Session, run: () => void): boolean {
    if (this.busyNow(s)) {
      this.held.set(s.id, run)
      return true
    }
    this.held.delete(s.id)
    run()
    return false
  }

  /** The held switch of a session whose turn just ended. */
  private release(s: Session): void {
    const run = this.held.get(s.id)
    if (!run) return
    if (!s.running) {
      // Stopped meanwhile: the next resume starts on the new model (pickModel reads the escalation).
      this.held.delete(s.id)
      s.live = null
      if (s.escalation?.queued) s.escalation = { ...s.escalation, queued: false }
      return this.changed(s)
    }
    if (this.busyNow(s) || s.ask || this.h.sessions.menuOnScreen(s)) return
    this.held.delete(s.id)
    run()
  }

  /**
   * Claude Code on another model in place via the Agent SDK (`setModel` + `applyFlagSettings`), falling back to
   * a restart if the live process has no in-place switcher.
   */
  private async switchClaudeInPlace(s: Session, model: string | null, effort: string | null): Promise<void> {
    if (s.escalation?.queued) s.escalation = { ...s.escalation, queued: false }
    try {
      await this.h.sessions.setClaudeModel(s, model, effort)
      this.changed(s)
    } catch {
      await this.restartOn(s)
    }
  }

  /**
   * Claude Code on another model in place: stop and resume with --model/--effort (pickModel).
   */
  private async restartOn(s: Session): Promise<void> {
    // live holds the model the process runs on now; pickModel takes it over the escalation.
    s.live = null
    if (s.escalation?.queued) s.escalation = { ...s.escalation, queued: false }
    this.changed(s)
    await this.h.sessions.restart(s).catch((e: Error) => console.error(`model switch of ${s.name}: ${e.message}`))
  }

  /** The switch itself: in place (/model, /effort), or a fresh session that takes over with a handoff brief. */
  async apply(s: Session): Promise<Session> {
    const e = s.escalation
    if (!e || (e.state !== 'proposed' && e.state !== 'dismissed')) throw new Error('no escalation to make')
    if (!s.running) throw new Error(`${s.key ?? s.name} is not running`)
    if (s.ask || this.h.sessions.menuOnScreen(s)) throw new Error(`${s.key ?? s.name} waits at a prompt: answer it first`)
    if (e.how === 'switch') {
      const was = { model: s.live?.model || s.pick?.model || null, effort: s.live?.effort ?? s.pick?.effort ?? null }
      s.escalation = { ...e, state: 'done', by: 'user', was, queued: false }
      if (agentOf(s) === 'claude') s.escalation.queued = this.later(s, () => void this.switchClaudeInPlace(s, e.model, e.effort))
      // Codex reads this preference for its next turn on the same thread.
      else if (agentOf(s) === 'codex') this.h.sessions.setCodexModel(s, e.model, modelName(e.model, 'codex'), e.effort)
      // agy takes /model in a running TUI, also mid-turn (from its next turn on); it has no /effort.
      else if (e.model) this.type(s, [`/model ${e.model}`])
    } else {
      const fresh = await this.takeOver(s, e)
      s.escalation = { ...e, state: 'done', by: 'user', fresh: fresh.id }
    }
    this.changed(s)
    return s
  }

  /** A fresh session on the stronger tier in the same folder, with what the old one did; the old one stops. */
  private async takeOver(s: Session, e: Escalation): Promise<Session> {
    const dir = s.cwd || s.dir
    const diff = await gitDiff(dir)
    const last = await this.h.sessions.cli(s).lastReply(s, 4000).then((r) => r?.text ?? null).catch(() => s.last?.text ?? null)
    const prompt = handoffBrief({ name: s.key ?? s.name, prompt: s.prompt, last, diff, why: e.why, from: choiceText({ agent: agentOf(s), model: s.pick?.model ?? null, effort: s.pick?.effort ?? null }) })
    const next = await this.h.sessions.start({
      dir: s.dir,
      prompt,
      name: `${s.name} · ${modelName(e.model, e.agent)}`,
      ...(s.key ? { key: s.key } : {}),
      agent: e.agent,
      ...(e.model ? { model: e.model } : {}),
      ...(e.effort ? { effort: e.effort } : {}),
      ...(s.parent ? { parent: s.parent } : {}),
      ...(e.agent === 'claude' && s.account ? { account: s.account } : {})
    })
    // Mark the replacement so it gets only one escalation.
    next.pick = { ...s.pick!, tier: e.to, agent: e.agent, model: e.model, effort: e.effort, reason: `took over from ${s.key ?? s.name}: ${e.why}`, at: new Date(this.now()).toISOString() }
    next.escalation = { ...e, state: 'done', from_session: s.id, fresh: null }
    this.changed(next)
    await this.h.sessions.stopped(s)
    return next
  }

  /** Handle the escalation card's buttons. */
  async act(s: Session, action: 'apply' | 'dismiss' | 'undo'): Promise<Session> {
    const e = s.escalation
    if (!e) throw new Error('no escalation')
    if (action === 'apply') return this.apply(s)
    if (action === 'dismiss') {
      if (e.state !== 'proposed') throw new Error('nothing to dismiss')
      s.escalation = { ...e, state: 'dismissed' }
      this.changed(s)
      return s
    }
    if (e.state !== 'done') throw new Error('nothing to take back')
    await this.undo(s)
    return s
  }

  /** Back to what it ran on: the old model and effort typed in, or the fresh session stopped and the old one resumed. */
  async undo(s: Session): Promise<boolean> {
    const e = s.escalation
    if (!e || e.state !== 'done') return false
    if (e.how === 'switch' && this.held.has(s.id)) {
      // Not switched yet: nothing to take back in the session.
      this.held.delete(s.id)
    } else if (e.how === 'switch') {
      if (!s.running) throw new Error(`${s.key ?? s.name} is not running`)
      if (s.ask || this.h.sessions.menuOnScreen(s)) throw new Error(`${s.key ?? s.name} waits at a prompt: answer it first`)
      const was = e.was ?? { model: s.pick?.model ?? null, effort: s.pick?.effort ?? null }
      s.escalation = { ...e, state: 'undone', queued: false }
      // Claude Code: back in place via Agent SDK (or restart fallback).
      if (agentOf(s) === 'claude') this.later(s, () => void this.switchClaudeInPlace(s, was.model, was.effort))
      else if (agentOf(s) === 'codex') this.h.sessions.setCodexModel(s, was.model, modelName(was.model, 'codex'), was.effort)
      else if (was.model) this.type(s, [`/model ${was.model}`])
    } else {
      const fresh = e.fresh ? this.h.sessions.find(e.fresh) : undefined
      if (fresh) {
        await this.h.sessions.stopped(fresh)
        this.h.sessions.rename(fresh, undefined, undefined, true)
      }
      if (!s.running) await this.h.sessions.resume(s)
    }
    s.escalation = { ...e, state: 'undone', queued: false }
    this.changed(s)
    return true
  }

  // ---- Learning

  /** Keep each picked session’s outcome for the classifier. */
  async record(s: Session, workingAtEnd: boolean): Promise<void> {
    // A fallback pick has no label from the task, so it says nothing about what kind of task needs which tier.
    if (!s.pick || s.pick.by === 'fallback') return
    const turns = await this.turns(s)
    const e = s.escalation
    const outcome = outcomeOf(s, turns, workingAtEnd)
    const r: ModelRecord = {
      id: s.id,
      label: s.pick.label,
      tier: s.pick.tier,
      ...(outcome === 'escalated' && e?.how === 'switch' ? { endTier: e.to, endOk: outcomeOf(s, turns, workingAtEnd, { ignoreEscalation: true }) === 'done' } : {}),
      outcome
    }
    this.records = [...this.records.filter((x) => x.id !== s.id), r].slice(-RECORDS_MAX)
    this.save()
  }

  private async turns(s: Session): Promise<number> {
    const path = this.h.sessions.cli(s).transcriptPath(s)
    if (!path) return 0
    const parser = this.h.sessions.cli(s).parser()
    const userTurns = (items: TranscriptItem[]): number => items.filter((i) => i.k === 'user' && !i.text.startsWith('<')).length
    if (agentOf(s) === 'claude') {
      const file = await readFile(path, 'utf8').catch(() => '')
      return file.split('\n').reduce((n, line) => n + userTurns(parser(line)), 0)
    }
    let n = 0
    await new Promise<void>((ok) => {
      const stop = follow(path, (items) => (n += userTurns(items)), { parser })
      setTimeout(() => (stop(), ok()), 300)
    })
    return n
  }
}

/** git diff --stat and the start of the diff, for a handoff brief; null outside git or without changes. */
function gitDiff(dir: string): Promise<string | null> {
  const run = (args: string[]): Promise<string> =>
    new Promise((ok) => execFile('git', ['-C', dir, ...args], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => ok(err ? '' : String(out))))
  return Promise.all([run(['diff', 'HEAD', '--stat']), run(['diff', 'HEAD'])]).then(([stat, diff]) => {
    if (!stat.trim()) return null
    const body = diff.length > 3000 ? `${diff.slice(0, 3000)}\n… (cut)` : diff
    return `${stat.trim()}\n\n${body.trim()}`
  })
}
