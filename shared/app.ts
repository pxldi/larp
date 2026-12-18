// Between the LARP app's main process and its window.
import type { AccountUsage } from './accounts.mts'
import type { OmpDialogAnswer } from './omp.mts'
import type { CodexAccountStatus, NoFolder } from './setup.ts'
import type { AccountChoice, AgentInfo, CheckResult, CodexChildAction, CodexDecision, DaemonConfig, DaemonEvent, HelperFacts, SearchHit, Session, StartRequest, TranscriptItem, UndoStep, VoiceCheck } from './protocol.ts'
import type { Project, ProjectColor, ProjectPatch } from './projects.mts'
import type { Result } from './session-tools.mts'
import type { NodeState } from './nodes.mts'
import type { PairOffer, PairedClient, RemotePeer, RemoteStatus } from './remote.mts'
import type { Resources } from './resources.mts'

export type ThemeMode = 'system' | 'light' | 'dark'

export type { AccountUsage } from './accounts.mts'

export type SessionToolEventOf = Extract<DaemonEvent, { type: 'session-tool' }>
export type ProjectChange = Extract<DaemonEvent, { type: 'project-change' }>
export type TicketChange = Extract<DaemonEvent, { type: 'ticket-change' }>

export interface Boot {
  theme: ThemeMode
  sessions: Session[]
  /** The projects, in sidebar order (none from a daemon that has no projects yet). */
  projects: Project[]
  /** Connected nodes (local + paired Tailscale remote nodes). */
  nodes: NodeState[]
  /** The daemon could not be reached or started. */
  error: string | null
  /** The daemon answered. The window shows it offline from the first frame when it did not. */
  up: boolean
  /** Session to show first (app started with --session <id>). */
  focus: string | null
}

/** What the settings' About shows: this app, the daemon it talks to, where its files are. */
export interface AppInfo {
  version: string
  electron: string
  /** up: it answers. version null: it answers but is older than GET /version (restart it). */
  daemon: { up: boolean; version: string | null; startedAt: string | null; socket: string }
  configDir: string
}

/** Desktop notifications: a session needs me, a session's turn ended, others changed my tickets; with sound. */
export interface NotifyPrefs {
  attention: boolean
  waiting: boolean
  /** "Your turn" also after a turn a background event started (a Monitor event, a finished command, a wake-up). */
  wakeups: boolean
  board: boolean
  sound: boolean
}

/** What main keeps for the window (app.json): the zoom and the notifications. */
export interface WindowPrefs {
  zoom: number
  notify: NotifyPrefs
}

/** Whether the window fills the screen, as the maximize button shows it. */
export interface WindowState {
  maximized: boolean
  fullscreen: boolean
}

export interface AgentApi {
  boot(): Promise<Boot>
  start(req: StartRequest): Promise<Session>
  /** Read a brief before its session starts (shared/clarify.mts): its open questions, and the check id to start with. */
  check(req: StartRequest): Promise<CheckResult>
  resume(id: string, cols: number, rows: number): Promise<Session>
  kill(id: string): Promise<void>
  /** Restart claude for a session (new settings apply, the conversation stays). */
  restart(id: string): Promise<Session>
  config(nodeId?: string): Promise<DaemonConfig>
  setConfig(c: Partial<DaemonConfig>, nodeId?: string): Promise<DaemonConfig>
  /**
   * With `worktree`, the session's own worktree goes too (refused while it has uncommitted changes). False: the
   * daemon did not know the session, and only its stale entry went.
   */
  remove(id: string, worktree?: boolean): Promise<boolean>
  /** Send a message to a running session (no pane needed). SDK sessions also accept image paths. */
  say(id: string, text: string, images?: string[], queue?: boolean): Promise<void>
  /** Interrupt the current SDK turn and keep the session open. */
  interrupt(id: string): Promise<void>
  /** Answer a waiting Claude Code / agy prompt card cleanly via the daemon. */
  respond(id: string, req: { choice?: number; text?: string; cancel?: boolean }): Promise<void>
  approveCodex(id: string, approval: string, decision: CodexDecision): Promise<void>
  answerOmpDialog(session: string, id: string, answer: OmpDialogAnswer): Promise<void>
  codexModels(profile: string | null, session?: string): Promise<AgentInfo['models']>
  codexAccount(profile: string, fresh?: boolean): Promise<CodexAccountStatus>
  setCodexModel(id: string, model: string, effort: string | null): Promise<Session>
  compactCodex(id: string): Promise<void>
  startCodexBackground(session: string, command: string): Promise<void>
  stopCodexBackground(session: string, itemId: string, processId: string): Promise<void>
  controlCodexChild(session: string, id: string, turnId: string, action: CodexChildAction): Promise<void>
  /** Open Claude Code's /permissions on its "Recently blocked" tab; false when it could not (a prompt or a turn is up). */
  reviewBlocks(id: string): Promise<{ open: boolean; empty: boolean }>
  /**
   * Dictation through Claude Code's voice mode: `start` records, `keep` every 2 s while it does, `stop` returns
   * the words (null: they could not be read), `cancel` drops them. `draft`: text typed into Claude Code's prompt
   * before that could not be put back there (a dialog came up), for the composer.
   */
  voice(id: string, action: 'start' | 'keep' | 'stop' | 'cancel'): Promise<{ text: string | null; draft?: string | null }>
  /** Whether the composer shows the mic for that session, and why it cannot be used. */
  voiceCheck(id: string): Promise<VoiceCheck>
  localVoiceCheck(): Promise<VoiceCheck>
  localVoiceSetup(action?: 'choose' | 'remove'): Promise<{ model: string | null; reason: string | null }>
  beginLocalVoiceCapture(id: string): Promise<void>
  endLocalVoiceCapture(id: string): void
  transcribeLocalVoice(id: string, audio: Uint8Array): Promise<string>
  cancelLocalVoice(id: string): void
  rename(id: string, name: string, key: string | null): Promise<Session>
  /** The projects (shared/projects.mts), in sidebar order. */
  projects(): Promise<Project[]>
  addProject(p: { name: string; color?: ProjectColor; folders?: string[] }): Promise<Project>
  updateProject(id: string, patch: ProjectPatch): Promise<Project>
  /** The sidebar order, first to last. */
  orderProjects(ids: string[]): Promise<Project[]>
  /** Its sessions go back to their folders' project, or none. */
  removeProject(id: string): Promise<void>
  /** Topic groups (shared/groups.mts): a call under /projects/:id/groups or /projects/:id/move. */
  groupCall(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: Record<string, unknown>): Promise<unknown>
  /** Put a session in a project by hand: an id, null for none, "auto" for its folders' one. Null: the daemon did not know it. */
  setProject(id: string, project: string | null): Promise<Session | null>
  /** The whole list, whenever it changes. */
  onProjects(cb: (list: Project[]) => void): () => void
  /** A session changed the projects or moved a session (LARP's MCP tools). */
  onProjectChange(cb: (c: ProjectChange) => void): () => void
  undoProjectChange(steps: UndoStep[]): Promise<void>
  /** Archive (stops it) or bring back. */
  /** `helpers`: the same for the session's helpers. Null: the daemon did not know it, and its stale entry went. */
  archive(id: string, on: boolean, helpers?: boolean): Promise<Session | null>
  /** Archive the session's helpers that are done; returns them. */
  archiveHelpers(id: string): Promise<Session[]>
  /** A helper: open one of its gates for one run, with the user's words (its lead gets a note). */
  openGate(id: string, gate: string, words: string): Promise<Session>
  /** Keep the gate shut: the helper's question gets that answer, the lead a note. */
  holdGate(id: string, gate: string, words: string): Promise<Session>
  /** What LARP sees in a helper's worktree and on GitHub (branch, PR, CI). Slow: it runs git and gh. */
  facts(id: string): Promise<HelperFacts>
  /** Write to a helper: typed in, or the result of its waiting ask_lead call. */
  messageHelper(id: string, text: string): Promise<{ delivered: 'tool' | 'typed' }>
  /** Archive a helper; one that is not verified needs `force` and a reason. */
  archiveHelper(id: string, force?: boolean, reason?: string): Promise<Session>
  /** Follow a session's terminal; output arrives through onData. */
  attach(id: string, cols: number, rows: number): Promise<void>
  detach(id: string): Promise<void>
  input(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  /** Follow a session's transcript; items arrive through onTranscript (first everything so far). */
  follow(id: string): Promise<void>
  unfollow(id: string): Promise<void>
  onTranscript(cb: (id: string, items: TranscriptItem[]) => void): () => void
  /** Prompts and answers in all sessions that contain `q`. */
  search(q: string): Promise<SearchHit[]>
  commands(dir: string, agent?: 'claude' | 'agy' | 'codex', session?: string, nodeId?: string): Promise<{ name: string; description: string; source: 'skill' | 'command' | 'built-in' }[]>
  /** Ticket titles of all boards by key, and each key prefix's ticket URL (with `{key}`). */
  tickets(): Promise<{ links: Record<string, string>; tickets: Record<string, { summary: string; status: string }> }>
  onTickets(cb: () => void): () => void
  openUrl(url: string): void
  /** Show a tracker's ticket or Confluence page in the app; false for any other address. */
  openInApp(url: string): Promise<boolean>
  /** The browser, also for Jira/Confluence (only for explicit "Open in …" buttons). */
  openExternal(url: string): void
  openCodexSession(id: string): Promise<void>
  copy(text: string): void
  copyImage(src: string): Promise<void>
  /** Store a pasted picture as a file on the target node; returns its daemon-local path. */
  saveImage(bytes: Uint8Array, mime: string, nodeId?: string): Promise<string>
  /** Path of a file dropped from the file manager. */
  pathFor(file: File): string
  /**
   * Folders in no project for the start forms' "Other folder …": checkouts in the project roots and the folders of
   * recent sessions (`seen`, `at` in ms), newest first. Gone folders, linked worktrees and temp or state folders left out.
   * `missing`: the paths of `check` (the projects' folders) that are not folders any more.
   */
  otherFolders(seen: { dir: string; at: number }[], check: string[], nodeId?: string): Promise<{ other: { dir: string; at: number }[]; missing: string[] }>
  /** Where a session with "No folder" runs. */
  noFolder(nodeId?: string): Promise<NoFolder>
  /** Browse directories on any node (used for remote folder picking). */
  browseFolder(path?: string | null, nodeId?: string): Promise<{ path: string; parent: string | null; home: string; entries: { name: string; path: string; isGit: boolean }[] }>
  /** Plan usage per account, the last known numbers (fetched in the background every few minutes). */
  usage(nodeId?: string): Promise<AccountUsage[]>
  resources(nodeId?: string): Promise<Resources>
  onUsage(cb: (u: AccountUsage[]) => void): () => void
  /** The accounts, and the one a session started in `dir` (for `key`) would get. */
  accounts(dir?: string | null, key?: string | null, nodeId?: string): Promise<AccountChoice>
  /** The CLIs a session can run (Claude Code, Antigravity CLI) and agy's models. */
  agents(nodeId?: string): Promise<AgentInfo[]>
  /** Connected Tailscale nodes (local + paired remotes). */
  nodes(): Promise<NodeState[]>
  onNodes(cb: (nodes: NodeState[]) => void): () => void
  remoteStatus(nodeId?: string): Promise<RemoteStatus>
  remoteConfig(patch: Record<string, unknown>): Promise<RemoteStatus & { serveError?: string | null }>
  remotePair(nodeId?: string, name?: string): Promise<PairOffer>
  remoteClients(nodeId?: string): Promise<PairedClient[]>
  remoteRevoke(clientId: string, nodeId?: string): Promise<void>
  remotePeers(nodeId?: string): Promise<{ peers: RemotePeer[] }>
  addRemoteNode(uri: string, deviceName?: string): Promise<NodeState>
  removeRemoteNode(nodeId: string): Promise<boolean>
  renameRemoteNode(nodeId: string, name: string): Promise<NodeState | null>
  exportRemoteBundle(label?: string): Promise<{ uri: string; count: number; skipped: string[] }>
  pickDir(): Promise<string | null>
  setTheme(mode: ThemeMode): Promise<void>
  appInfo(): Promise<AppInfo>
  windowPrefs(): Promise<WindowPrefs>
  setWindowPrefs(p: { zoom?: number; notify?: Partial<NotifyPrefs> }): Promise<WindowPrefs>
  /** Open LARP's config folder in the file manager. */
  openConfigDir(): void
  onData(cb: (id: string, data: string) => void): () => void
  onDetached(cb: (id: string, reason: string) => void): () => void
  onSession(cb: (s: Session) => void): () => void
  /** What a session's tool did that is not kept on the session (open_view, notify; shared/session-tools.mts). */
  onSessionTool(cb: (e: SessionToolEventOf) => void): () => void
  /** A session's results, each with whether its file is gone. */
  toolResults(id: string): Promise<(Result & { gone: boolean })[]>
  /** The user dismisses a result or proposal. */
  toolDrop(id: string, what: 'results' | 'proposals', item: string): Promise<Session>
  /** A session's escalation card (shared/model-choice.mts): switch, not now, or take it back. */
  escalate(id: string, action: 'apply' | 'dismiss' | 'undo'): Promise<Session>
  /** A session changed a ticket through LARP's ticket tools. */
  onTicketChange(cb: (e: TicketChange) => void): () => void
  onRemoved(cb: (id: string) => void): () => void
  onDaemon(cb: (online: boolean) => void): () => void
  onFocus(cb: (id: string) => void): () => void
  /** A session needs me or finished its turn and the sound is on: play the chime. */
  onRing(cb: (id: string) => void): () => void
  /** The title bar's window controls: the window has no frame of its own. */
  minimize(): void
  toggleMaximize(): void
  closeWindow(): void
  windowState(): Promise<WindowState>
  onWindowState(cb: (s: WindowState) => void): () => void
}
