// The board side of LARP: every tracker in a registry, polled and cached, with change notifications,
// comments, sub-tasks and sessions per ticket. IPC: `board:*` for any tracker (the renderer's
// window.board, each call names its tracker), `jira:*` for Confluence pages (window.jira).
import type { DailyTicket } from '../../../shared/daily.mts'
import { notifyPrefs } from '../notify-prefs'
import { type BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import type { Activity, Boot, Issue, JiraAddRequest, QuestAddRequest, Snapshot, Tracker, TrackerList } from '../../../shared/board'
import { isTicketKey, issueUrl, keyInHref } from '../../../shared/keys.mts'
import type { CheckResult, HeldStart, Session, StartRequest } from '../../../shared/protocol'
import { isHeld, ticketWords } from '../../../shared/clarify.mts'
import { api, socket } from '../daemon-client'
import { otherFolders, pickerStart } from '../repos.mts'
import { DEMO } from '../jira/demo'
import { startExtensions, stopExtensions } from '../extensions'
import { addJira, addQuest, jiraProbe, loadSetup, removeTracker, questLogin, sessionsOff, setSessions, type Setup } from './config'
import { TicketTools } from './tickets.mts'
import type { TicketAnswerMsg, TicketCallMsg } from '../../../shared/tickets.mts'
import { openBrowser } from '../browser'
import { probe } from '../quest/tracker.mts'
import { TrackerRegistry } from './registry.mts'
import { setupAttachments } from './attachments'
import { readFrame } from '../../../shared/cursors.mts'
import { rememberDir, suggestDir } from '../../../shared/ticket-dir.mts'
import { boardDiff, type BoardChange, type BoardSeen } from '../../../shared/manager.mts'
import { APP_NAME } from '../../../shared/brand.mts'
import { appEnv } from '../../../shared/env.mts'
import { columnFor, type TicketMove } from '../../../shared/review-queue.mts'

const POLL_MS = 90_000
const STALE_ON_FOCUS_MS = 30_000
/** For test runs against the real Jira: reading works, nothing is ever written. */
const READONLY = appEnv('JIRA_READONLY') === '1'
const guard = (what: string): void => {
  if (READONLY) throw new Error(`${what} blocked: Jira is read-only in this run (LARP_JIRA_READONLY=1)`)
}
const checkKey = (key: string): void => {
  if (!isTicketKey(key)) throw new Error('Invalid key')
}

let getWin: () => BrowserWindow | null = () => null
let icon = ''
let setup: Setup = { trackers: [], extensions: {}, projectsDir: '~/work/projects', dataDir: '', extDir: '', error: null }
let registry: TrackerRegistry | null = null
let onTickets: () => void = () => {}
let state: {
  /** Repo last used for a ticket's session, by ticket key, by `epic:KEY` and by `project:PREFIX`. */
  claudeDirs?: Record<string, string>
} = {}

const statePath = (): string => join(setup.dataDir, 'state.json')
const send = (channel: string, ...args: unknown[]): void => {
  const w = getWin()
  if (w && !w.isDestroyed()) w.webContents.send(channel, ...args)
}

async function saveState(): Promise<void> {
  await mkdir(setup.dataDir, { recursive: true })
  await writeFile(statePath(), JSON.stringify(state))
}

function notify(title: string, body: string, key?: string): void {
  const n = new Notification({ title, body, icon, silent: !notifyPrefs().sound })
  n.on('click', () => {
    const w = getWin()
    w?.show()
    w?.focus()
    if (key) send('board:select', key)
  })
  n.show()
}

/** Others changed my tickets: tell the window, and the desktop when the window is not in front. */
function reportActivity(tracker: string, events: Activity[]): void {
  send('board:activity', tracker, events)
  if (getWin()?.isFocused() || !Notification.isSupported() || !notifyPrefs().board) return
  const byKey = new Map<string, Activity[]>()
  for (const e of events) byKey.set(e.key, [...(byKey.get(e.key) ?? []), e])
  if (byKey.size > 3) {
    notify(`${byKey.size} tickets changed`, [...byKey.keys()].join(', '))
    return
  }
  for (const [key, list] of byKey) {
    const e = list[list.length - 1]
    const more = list.length > 1 ? ` (+${list.length - 1})` : ''
    const what = e.kind === 'comment' ? `Comment: ${e.text}` : e.kind === 'status' ? `Status ${e.text}` : e.text
    notify(`${key} · ${e.who}${more}`, `${what}\n${e.summary}`, key)
  }
}

/** Each board as the manager's feed last saw it (shared/manager.mts boardDiff). */
const fed = new Map<string, BoardSeen>()

/** The folder a ticket's session would start in, when the app knows one (never guessed). */
async function dirForKey(key: string): Promise<string | null> {
  const epic = registry?.find(key)?.issue.parent?.key ?? null
  return suggestDir(state.claudeDirs ?? {}, key, epic && isTicketKey(epic) ? epic : null, await repoForKey(key))
}

/**
 * The manager hears of tickets created, moved and assigned (daemon/manager.mts board). The first snapshot of a
 * board brings nothing. A move the app made itself (the board's own status menu) counts as well. While the manager is
 * off the daemon drops them. Every snapshot also lists where each ticket is now: at the Auto level the manager starts
 * the ones in its column (shared/manager-auto.mts). The tickets it answers with start here like any ticket.
 */
async function feedManager(id: string, snap: Snapshot | null): Promise<void> {
  if (!snap) return
  const { seen, changes } = boardDiff(fed.get(id), { tracker: id, columns: snap.columns, issues: snap.issues })
  fed.set(id, seen)
  const withDir: BoardChange[] = []
  for (const c of changes) withDir.push(c.kind === 'moved' ? { ...c, dir: await dirForKey(c.key) } : c)
  const present = snap.issues.map((i) => ({ tracker: id, key: i.key, summary: i.summary, column: seen.get(i.key)?.column ?? i.statusName }))
  type Start = { key: string; dir?: string; title: string; why: string; rule?: 'ticketStart' | 'autoStart' }
  const r = await api<{ start: Start[] }>('POST', '/manager/board', { changes: withDir, present }).catch(() => ({ start: [] as Start[] }))
  for (const x of r.start) {
    const dir = x.dir ?? (await dirForKey(x.key))
    if (!dir) {
      console.log(`board: no folder known for ${x.key}; the manager does not start it`)
      continue
    }
    await startTicketSession({ dir, key: x.key, prompt: `/ticket ${x.key}`, worktree: true, title: x.title, rule: { id: x.rule ?? 'ticketStart', why: x.why } }).catch((e: Error) =>
      console.log(`board: the manager could not start ${x.key}: ${e.message}`)
    )
  }
}

/**
 * Accept in the review queue (shared/review-queue.mts): move the session's ticket into the column the user set for
 * its board. Only a key one of LARP's boards knows counts as a ticket; anything else is left alone. The board in the
 * window updates from a fresh snapshot.
 */
export async function moveTicket(key: string, columns: Record<string, string>): Promise<{ ticket?: TicketMove; ticketNote?: string }> {
  if (!registry || !isTicketKey(key)) return {}
  const found = registry.find(key)
  const want = found ? columns[found.tracker] : undefined
  if (!found || !want) return {}
  const c = columnFor(registry.last(found.tracker)?.columns ?? [], want)
  if (!c) return { ticketNote: `its board has no column "${want}"` }
  if (c.column.statusIds.includes(found.issue.statusId)) return { ticketNote: `${key} is in ${c.column.name} already` }
  if (READONLY) return { ticketNote: `${key} stays: the board is read-only in this run` }
  try {
    const issue = registry.update(found.tracker, await registry.get(found.tracker).transition(key, c.column.statusIds[0]))
    void registry.refresh(found.tracker).catch(() => {})
    return { ticket: { tracker: found.tracker, key, from: { statusId: found.issue.statusId, name: found.issue.statusName }, to: { statusId: issue.statusId, name: c.column.name } } }
  } catch (e) {
    return { ticketNote: `${key} stays in ${found.issue.statusName}: ${(e as Error).message}` }
  }
}

/** Undo of an Accept: the ticket back where it was. A note when it could not be moved. */
export async function moveTicketBack(t: TicketMove): Promise<string | null> {
  if (!registry || !isTicketKey(t.key)) return null
  if (READONLY) return `${t.key} stays: the board is read-only in this run`
  try {
    registry.update(t.tracker, await registry.get(t.tracker).transition(t.key, t.from.statusId))
    void registry.refresh(t.tracker).catch(() => {})
    return null
  } catch (e) {
    return `${t.key} stays in ${t.to.name}: ${(e as Error).message}`
  }
}

/** Every board's tickets as the Daily overview lists them. */
export function dailyTickets(): DailyTicket[] {
  if (!registry) return []
  const out: DailyTicket[] = []
  for (const id of registry.ids())
    for (const i of registry.last(id)?.issues ?? [])
      out.push({ tracker: id, key: i.key, summary: i.summary, status: i.statusName, category: i.statusCategory, priority: i.priority, updated: i.updated, mine: i.mine })
  return out
}

/** Ticket titles and statuses of all boards, and where each prefix's tickets open (chat links, session titles). */
export function boardTickets(): { links: Record<string, string>; tickets: Record<string, { summary: string; status: string }> } {
  const tickets: Record<string, { summary: string; status: string }> = {}
  const links: Record<string, string> = {}
  if (!registry) return { links, tickets }
  for (const t of registry.info()) for (const p of t.prefixes) if (t.issueUrl) links[p] ??= t.issueUrl
  for (const id of registry.ids())
    for (const i of [...(registry.last(id)?.issues ?? []), ...(registry.last(id)?.subtasks ?? [])])
      tickets[i.key] = { summary: i.summary, status: i.statusName }
  return { links, tickets }
}

/** The repo a ticket's session should start in: a folder named after the ticket in the projects dir. */
async function repoForKey(key: string): Promise<string | null> {
  const projects = setup.projectsDir.replace(/^~(?=\/|$)/, homedir())
  const want = key.toLowerCase().replace('-', '-?')
  const re = new RegExp(`(^|[^a-z0-9])${want}([^0-9]|$)`)
  for (const n of await readdir(projects).catch(() => []))
    if (re.test(n.toLowerCase()) && existsSync(join(projects, n, '.git'))) return join(projects, n)
  return null
}

/**
 * A link the app was about to open in the browser: tickets and Confluence pages of my trackers open in the
 * app instead (ticket pane, Confluence tab). Returns false for everything else.
 */
export function openInApp(url: string): boolean {
  if (!registry) return false
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  for (const t of registry.info()) {
    if (!t.site || u.origin !== new URL(t.site).origin) continue
    const key = keyInHref(u.pathname, [t.issueUrl]) ?? (t.kind === 'jira' ? u.searchParams.get('selectedIssue') : null)
    if (isTicketKey(key)) {
      send('board:select', key)
      return true
    }
    if (t.capabilities.confluence && u.pathname.startsWith('/wiki/')) {
      send('jira:page', u.href)
      return true
    }
  }
  return false
}

/**
 * Start a session through the daemon; for a ticket of a tracker that has its own first prompt (QUEST) that
 * prompt replaces `/ticket KEY`, and a tracker that shows who works on a ticket gets the session and its branch.
 * Every start from the app goes through here (Claude button, a card dropped on a pane, the new-session box).
 */
function trackerFor(key: string | undefined) {
  const id = key && registry ? (registry.find(key)?.tracker ?? registry.route(key)) : null
  return id ? registry!.get(id) : null
}

export async function startTicketSession(req: StartRequest): Promise<Session> {
  const t = trackerFor(req.key)
  const prompt = await ticketBrief(req, t)
  const r = await api<Session | HeldStart>('POST', '/sessions', { ...req, prompt })
  // A board start the manager held for its questions: nothing to link; its card has them.
  if (isHeld(r)) throw new Error(`not started: ${r.questions.length} open question${r.questions.length === 1 ? '' : 's'}`)
  const s = r
  if (t?.linkSession && req.key && !READONLY) {
    const where = basename(s.worktree?.repo ?? s.dir)
    void t
      .linkSession(req.key, { id: s.id, name: `${APP_NAME} · ${where}`, branch: s.worktree?.branch ?? null })
      .catch((e: Error) => console.log(`board: linking ${req.key} to session ${s.id} failed: ${e.message}`))
  }
  return s
}

/**
 * `/ticket KEY` becomes the ticket's text when its tracker writes one (QUEST has no /ticket skill). Words after the
 * key, such as a Clarified block, stay under that text so the session still gets them.
 */
async function ticketBrief(req: StartRequest, t = trackerFor(req.key)): Promise<string | undefined> {
  const words = ticketWords(req.prompt, req.key)
  if (!t?.sessionPrompt || words == null) return req.prompt
  const text = await t.sessionPrompt(req.key!).catch(() => null)
  if (!text) return req.prompt
  return words ? `${text}\n\n${words}` : text
}

/** The check before a start reads the same brief the start will send (ticketBrief). */
export async function checkTicketBrief(req: StartRequest): Promise<CheckResult> {
  return api<CheckResult>('POST', '/sessions/check', { ...req, prompt: await ticketBrief(req) })
}

/**
 * Run the sessions' ticket tools (daemon/tickets.mts relays them): the app holds the board logins, so the calls come
 * here over a socket of the daemon's and only their answers go back. Reconnects while the app runs.
 */
function serveTickets(r: TrackerRegistry): void {
  const tools = new TicketTools({
    registry: r,
    open: async () => {
      const off = await sessionsOff()
      return new Set(off.all ? [] : r.ids().filter((id) => !off.ids.has(id)))
    },
    readonly: READONLY,
    changed: (id) => void feedManager(id, r.last(id))
  })
  let wait = 1000
  const connect = (): void => {
    const ws = socket('/tickets/app')
    ws.on('open', () => (wait = 1000))
    ws.on('message', async (raw) => {
      let m: TicketCallMsg
      try {
        m = JSON.parse(String(raw)) as TicketCallMsg
      } catch {
        return
      }
      let answer: TicketAnswerMsg
      try {
        const a = await tools.call(m.tool, m.args ?? {})
        answer = { id: m.id, ok: true, result: a.result, ...(a.wrote ? { wrote: a.wrote } : {}) }
        if (a.wrote) console.log(`board: ${m.by.name} ${a.wrote.what} (${a.wrote.board})`)
      } catch (e) {
        answer = { id: m.id, ok: false, error: (e as Error).message }
      }
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(answer))
    })
    ws.on('close', () => setTimeout(connect, (wait = Math.min(wait * 2, 15_000))))
    ws.on('error', () => ws.close())
  }
  connect()
}

export function stopBoard(): void {
  stopExtensions()
  registry?.stop()
}

/** The window came to the front: fetch again the boards older than half a minute. */
export function onWindowFocus(): void {
  if (!registry) return
  for (const id of registry.ids()) {
    const s = registry.last(id)
    if (!s || Date.now() - Date.parse(s.fetchedAt) > STALE_ON_FOCUS_MS) registry.refresh(id).catch(() => {})
  }
}

export async function setupBoard(win: () => BrowserWindow | null, iconPath: string, ticketsChanged: () => void): Promise<void> {
  getWin = win
  icon = iconPath
  onTickets = ticketsChanged
  setup = await loadSetup()
  try {
    state = { ...state, ...(JSON.parse(await readFile(statePath(), 'utf8')) as typeof state) }
  } catch {
    /* first start */
  }
  registry = new TrackerRegistry({
    cacheDir: setup.dataDir,
    events: {
      snapshot: (id, s) => {
        send('board:snapshot', id, s)
        onTickets()
        void feedManager(id, s)
      },
      refreshing: (id, busy) => send('board:refreshing', id, busy),
      activity: reportActivity
    }
  })
  /** The others' pointers on a board go to the window as they come. */
  const relayCursors = (t: Tracker): void => {
    t.cursors?.listen((m) => send('board:cursor', t.id, m))
  }
  for (const t of setup.trackers) {
    await registry.add(t)
    relayCursors(t)
  }
  const r = registry
  const cursorsOf = (id: unknown) => (typeof id === 'string' && r.ids().includes(id) ? r.get(id).cursors : undefined)
  ipcMain.on('board:cursor-show', (_e, id: unknown, on: unknown) => cursorsOf(id)?.show(on === true))
  ipcMain.on('board:cursor-send', (_e, id: unknown, raw: unknown) => {
    const f = readFrame(raw)
    if (f) cursorsOf(id)?.send(f)
  })

  /** The trackers for the window, each with its "Sessions may use this board" switch. */
  const list = async (): Promise<TrackerList> => {
    const off = await sessionsOff()
    return { trackers: r.info().map((t) => ({ ...t, sessions: !off.all && !off.ids.has(t.id) })), error: setup.error }
  }
  ipcMain.handle('board:trackers', list)
  ipcMain.handle('board:sessions', async (_e, id: string, on: boolean): Promise<TrackerList> => {
    if (!r.ids().includes(String(id))) throw new Error(`Unknown tracker "${id}"`)
    await setSessions(String(id), on === true)
    const l = await list()
    send('board:trackers', l)
    return l
  })
  serveTickets(r)
  ipcMain.handle('board:boot', async (_e, id: string): Promise<Boot> => {
    // A tracker that cannot run (no token …) says so right away instead of with the first fetch.
    let error: string | null = null
    if (!r.last(id)) await r.refresh(id).catch((e: Error) => (error = e.message))
    return { snapshot: r.last(id), error }
  })
  ipcMain.handle('board:refresh', (_e, id: string) => r.refresh(id))
  ipcMain.handle('board:comments', async (_e, id: string, key: string) => {
    checkKey(key)
    return r.get(id).comments(key)
  })
  ipcMain.handle('board:issue', async (_e, id: string, key: string) => {
    checkKey(key)
    return r.get(id).issue(key)
  })
  ipcMain.handle('board:add-comment', async (_e, id: string, key: string, text: string) => {
    guard('Comment')
    if (!isTicketKey(key) || !String(text).trim()) throw new Error('Empty comment')
    return r.get(id).addComment(key, String(text))
  })
  ipcMain.handle('board:create-subtask', async (_e, id: string, parentKey: string, summary: string) => {
    guard('Sub-task')
    if (!isTicketKey(parentKey) || !String(summary).trim()) throw new Error('Title missing')
    const issue = await r.get(id).createSubtask(parentKey, String(summary).trim())
    r.addSubtask(id, issue)
    return issue
  })
  ipcMain.handle('board:assignable', async (_e, id: string, key: string, query: string) => {
    checkKey(key)
    return r.get(id).assignable(key, String(query ?? ''))
  })
  ipcMain.handle('board:assign', async (_e, id: string, key: string, accountId: string | null): Promise<Issue> => {
    guard('Assignment')
    checkKey(key)
    const issue = r.update(id, await r.get(id).assign(key, accountId))
    void feedManager(id, r.last(id))
    return issue
  })
  ipcMain.handle('board:transition', async (_e, id: string, key: string, statusId: string): Promise<Issue> => {
    guard('Status change')
    checkKey(key)
    const issue = r.update(id, await r.get(id).transition(key, String(statusId)))
    void feedManager(id, r.last(id))
    return issue
  })
  // Only the explicit "Open in …" goes to the browser; everything else stays in the app.
  ipcMain.handle('board:browser', async (_e, id: string, key: string) => {
    const t = r.get(id)
    if (t.issueUrl && isTicketKey(key)) await shell.openExternal(issueUrl(t.issueUrl, key))
  })
  ipcMain.handle('board:open', (_e, key: string) => {
    if (isTicketKey(key)) send('board:select', key)
  })
  ipcMain.handle('board:agent-sessions', async () => ({
    installed: true,
    sessions: await api<Session[]>('GET', '/sessions').catch(() => [])
  }))
  ipcMain.handle('board:agent-open', (_e, id?: string) => {
    if (id) send('focus', id)
  })
  ipcMain.handle('board:claude-dirs', async (_e, _id: string, key: string, epic: string | null) => {
    const suggested = suggestDir(state.claudeDirs ?? {}, key, epic && isTicketKey(epic) ? epic : null, await repoForKey(key))
    // No linked worktrees: a dropped ticket starts in the first of these when none is suggested.
    const recent = (await otherFolders([])).map((x) => x.dir).filter((x) => x !== suggested).slice(0, 14)
    return { suggested, recent, mode: 'larp' as const }
  })
  ipcMain.handle('board:claude-start', async (_e, id: string, key: string, epic: string | null, dir: string, account: string | null) => {
    checkKey(key)
    const abs = resolve(String(dir).replace(/^~(?=\/|$)/, homedir()))
    const last = r.last(id)
    const title = [...(last?.issues ?? []), ...(last?.subtasks ?? [])].find((i) => i.key === key)?.summary
    // The ticket works in its own worktree next to the repo; the new session shows up in the layout.
    const s = await startTicketSession({
      dir: abs,
      key,
      prompt: `/ticket ${key}`,
      worktree: true,
      title,
      ...(typeof account === 'string' && account ? { account } : {})
    })
    send('focus', s.id)
    state.claudeDirs = rememberDir(state.claudeDirs ?? {}, key, epic && isTicketKey(epic) ? epic : null, abs)
    void saveState()
  })
  // The New session dialog started a session for a ticket: its folder is the one to offer next time.
  ipcMain.handle('board:claude-used', async (_e, key: string, epic: string | null, dir: string) => {
    checkKey(key)
    const abs = resolve(String(dir).replace(/^~(?=\/|$)/, homedir()))
    state.claudeDirs = rememberDir(state.claudeDirs ?? {}, key, epic && isTicketKey(epic) ? epic : null, abs)
    await saveState()
  })
  ipcMain.handle('board:pick-dir', async () => {
    const w = getWin()
    if (!w) return null
    const res = await dialog.showOpenDialog(w, {
      title: 'Repo for the Claude session',
      defaultPath: await pickerStart(),
      properties: ['openDirectory']
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })

  const has = <K extends keyof Tracker>(id: string, m: K): NonNullable<Tracker[K]> => {
    const t = r.get(id)
    if (!t[m]) throw new Error(`${t.name} cannot do that`)
    return (t[m] as (...a: never[]) => unknown).bind(t) as NonNullable<Tracker[K]>
  }
  ipcMain.handle('board:checklists', async (_e, id: string, key: string) => {
    checkKey(key)
    return has(id, 'checklists')(key)
  })
  ipcMain.handle('board:check-item', async (_e, id: string, key: string, itemId: string, done: boolean) => {
    guard('Checklist change')
    checkKey(key)
    return has(id, 'checkItem')(key, String(itemId), done === true)
  })
  ipcMain.handle('board:archive', async (_e, id: string, key: string) => {
    guard('Archive')
    checkKey(key)
    await has(id, 'archive')(key)
    r.refresh(id).catch(() => {})
  })
  setupAttachments(r, getWin)
  ipcMain.handle('board:quest-probe', async (_e, url: string, token: string) => {
    if (DEMO) throw new Error('Not in demo mode')
    return probe(String(url).trim().replace(/\/+$/, ''), String(token).trim())
  })
  /** A tracker the setup added: run it, tell the window, fetch its board. */
  const added = async (t: Tracker): Promise<TrackerList> => {
    await r.add(t)
    relayCursors(t)
    setup.error = null
    const l = await list()
    send('board:trackers', l)
    r.refresh(t.id).catch(() => {})
    onTickets()
    return l
  }
  ipcMain.handle('board:quest-add', async (_e, req: QuestAddRequest) => added(await addQuest(req)))
  let login: AbortController | null = null
  ipcMain.handle('board:quest-login', async (_e, url: string) => {
    login?.abort()
    const ctl = (login = new AbortController())
    try {
      return await questLogin(String(url), openBrowser, ctl.signal)
    } finally {
      if (login === ctl) login = null
    }
  })
  ipcMain.handle('board:quest-cancel-login', () => login?.abort())
  ipcMain.handle('board:jira-probe', (_e, site: string, email: string, token: string) => jiraProbe(site, email, token))
  ipcMain.handle('board:jira-add', async (_e, req: JiraAddRequest) => added(await addJira(req)))
  /** A tracker the settings removed: out of trackers.json, stopped, and gone from the window. */
  ipcMain.handle('board:remove', async (_e, id: string): Promise<TrackerList> => {
    await removeTracker(String(id))
    if (r.ids().includes(String(id))) r.get(String(id)).cursors?.show(false)
    r.remove(String(id))
    const l = await list()
    send('board:trackers', l)
    onTickets()
    return l
  })

  ipcMain.handle('jira:confluence', async (_e, id: string, url: string) => {
    const t = r.get(id)
    if (!t.capabilities.confluence || !t.confluence) throw new Error(`${t.name} has no Confluence`)
    return t.confluence(String(url))
  })
  startExtensions({
    getWin,
    sections: setup.extensions,
    demo: DEMO,
    readonly: READONLY,
    stateDir: setup.extDir,
    notify: (title, body) => notify(title, body)
  })
  void r.refreshAll()
  setInterval(() => {
    const w = getWin()
    if (w && !w.isMinimized()) void r.refreshAll()
  }, POLL_MS)
}
