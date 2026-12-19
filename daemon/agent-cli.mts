// What the daemon needs from an agent to run a session with it: how to start and resume it, where
// its transcript is and how to read it, and what its hooks say. No agent runs in a terminal: Claude Code uses the
// Agent SDK, Codex its App Server, Antigravity ACP and OMP RPC.
import type { AgentKind } from '../shared/agent-kind.mts'
import type { HelperMode } from '../shared/helpers.mts'
import type { OmpDialog, OmpDialogAnswer } from '../shared/omp.mts'
import type { ClaudePrompt, ClaudePromptAnswer, CodexApproval, CodexBackgroundTerminal, CodexChildAction, CodexDecision, Session, Status, TranscriptItem, UnsentMessage } from '../shared/protocol.ts'
import type { LineParser } from './transcript.mts'

/** One running agent process and what LARP can ask of it. */
export interface SessionProcess {
  /** What the process printed, as plain text: a failed exit shows the end of it. */
  onData(listener: (text: string) => void): unknown
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): unknown
  kill(): void
  submit(text: string, images?: string[]): void
  sendMessage(text: string, images: string[], queue: boolean): Promise<void>
  interrupt(): void
  compact?(): boolean
  approve?(id: string, decision: CodexDecision): boolean
  answerClaudePrompt?(id: string, answer: ClaudePromptAnswer): boolean
  setModel?(model: string | null, effort: string | null): Promise<void>
  setMode?(mode: string): Promise<string | null>
  backgroundTasks?(toolUseId?: string): Promise<boolean>
  respondDialog?(id: string, answer: OmpDialogAnswer): boolean
  startBackground?(command: string): Promise<void>
  stopBackground?(itemId: string, processId: string): Promise<boolean>
  controlChild?(id: string, turnId: string, action: CodexChildAction): Promise<boolean>
}

export type Launch = {
  open(env: Record<string, string>, events: {
    state(state: string, wake?: boolean): void
    thread(id: string): void
    approval?(approval: CodexApproval | null): void
    claudePrompt?(prompt: ClaudePrompt | null): void
    claudeMode?(mode: string | null): void
    /** The messages sent to it that its turns have not taken yet (Session.unsent). */
    unsent?(messages: UnsentMessage[]): void
    /** Its Remote Control link to claude.ai. */
    remote?(url: string | null): void
    /** Something the agent said that its transcript does not have (a used-up quota); null clears it. */
    notice?(text: string | null): void
    cwd?(dir: string | null): void
    tasks?(items: TranscriptItem[]): void
    promptSubmitted?(payload: Record<string, unknown>): Promise<void>
    turnStopped?(payload: Record<string, unknown>): Promise<void>
    dialog?(dialog: OmpDialog | null): void
    media?(paths: string[]): void
    live?(live: NonNullable<Session['live']>): void
    background?(terminals: CodexBackgroundTerminal[]): void
    agents?(count: number, codexTurns: Record<string, string>): void
  }): SessionProcess
}

/** What one line of the session's hook file says. */
export interface HookInfo {
  /** Transcript items it stands for (the task list comes live from these). */
  items?: TranscriptItem[]
  /** The conversation id, from the session's own SessionStart. */
  agentId?: string
  /** A subagent's conversation started. */
  child?: string
  /** A turn ended somewhere in the session's tree: true when nothing of it runs any more (agy's fullyIdle). */
  idle?: boolean
  /** The folder the session works in now. */
  cwd?: string
}

/** What the process reported that bears on the session's status. */
export interface Signals {
  state: string | null
  /** A prompt waits for the user. */
  pending: boolean
}

/**
 * What a session's kind adds to its process (leads and helpers), on every start and every resume:
 * Claude Code renders an appended prompt again from the flags after a compaction.
 */
export interface Role {
  /** The role's prompt: a file for --append-system-prompt-file (claude), the text agy adds to its system prompt. */
  prompt: { file: string; text: string } | null
  /** Folders the session may use besides its own (the crew's notes folder): --settings for claude, --add-dir for agy. */
  addDirs: string[]
  /** Hook commands: gate checks before Bash (helpers), compaction brief and roster (leads). */
  hooks: { gate?: string; preCompact?: string; afterCompact?: string }
  /** Auto-compact window instead of the daemon's; null: the daemon's. */
  window: number | null
  /** The permission mode it starts and resumes in (helpers; see HelperMode). */
  mode?: HelperMode | null
  /** The built-in tools a helper may use. */
  tools?: string[] | null
}

export interface AgentCli {
  readonly kind: AgentKind
  /** A new session. Writes what this one process needs (settings, hook folder) first. */
  start(s: Session, o: { model: string | null; effort: string | null; role?: Role | null }): Promise<Launch>
  /** The same conversation again; null when there is none to go back to (start anew). */
  resume(s: Session, role?: Role | null): Promise<Launch | null>
  /** The session's transcript file; null while the CLI has not made one (agy before its first prompt). */
  transcriptPath(s: Session): string | null
  /** A fresh parser for one pass over one transcript. */
  parser(o?: { sidechain?: boolean }): LineParser
  /** The start of the last answer (cheap: reads the tail). `raw`: that many characters as written. */
  lastReply(s: Session, raw?: number): Promise<Session['last']>
  /** Subagents at work, from their files; null when the CLI reports them otherwise (hooks). */
  runningAgents(s: Session): Promise<number | null>
  /** Subagents as `agent` items, followed live. */
  followAgents(s: Session, onItems: (items: TranscriptItem[]) => void): () => void
  /** One subagent's own transcript, when the CLI keeps one LARP can show. */
  agentFile(s: Session, agentId: string): string | null
  /** The file the session's hooks append to, one JSON line per call. */
  hookFile(s: Session): string
  readHook(line: string): HookInfo
  /** The status from what the process shows; undefined when its hooks write the status file themselves. */
  status?(sig: Signals, current: Status): Status | null
  /** Files and folders of the session to remove with it. */
  files(s: Session): string[]
}
