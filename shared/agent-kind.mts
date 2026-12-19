// The agents LARP can run a session with, and which features each one has.
// Shared by the daemon and the app: the app hides or marks what a session's CLI cannot do.

export type AgentKind = 'claude' | 'agy' | 'codex' | 'omp'

export const AGENT_KINDS: AgentKind[] = ['claude', 'agy', 'codex', 'omp']

export const OMP_EFFORT_RE = /^(off|minimal|low|medium|high|xhigh|max|persistent|auto)$/
export const CODEX_EFFORT_RE = /^(none|minimal|low|medium|high|xhigh|max|ultra|persistent)$/

/**
 * Sessions from before agents were a choice have no `agent`: they all ran Claude Code. Tabs without a
 * session (board, ticket) pass nothing and count as Claude, which shows no agent tag.
 */
export const agentOf = (s?: { agent?: AgentKind | null } | null): AgentKind => s?.agent ?? 'claude'

export const isAgentKind = (v: unknown): v is AgentKind => AGENT_KINDS.includes(v as AgentKind)

export const AGENT_NAMES: Record<AgentKind, string> = { claude: 'Claude Code', agy: 'Antigravity', codex: 'Codex', omp: 'Oh My Pi' }
/** The short name in running text ("Message Claude …"). `agy` is only the internal id, never shown. */
export const AGENT_SHORT: Record<AgentKind, string> = { claude: 'Claude', agy: AGENT_NAMES.agy, codex: AGENT_NAMES.codex, omp: AGENT_NAMES.omp }

export interface Features {
  /** Accounts from config.json (Claude config dirs); agy runs on its own login. */
  accounts: boolean
  /** Model and effort switched in the running session (/model, /effort). */
  modelMenu: boolean
  /** /compact from the context menu. */
  compact: boolean
  /** LARP's auto-compact window (a Claude Code setting). */
  autoCompact: boolean
  /** Remote Control link to claude.ai. */
  remoteControl: boolean
  /** Slash command completion from the user's and the repo's skills. */
  slashCommands: boolean
  /** Subagents as cards with their own conversation. */
  subagentCards: boolean
  /** The plan usage meter in the sidebar. */
  usageMeter: boolean
  /** Reports turn boundaries in the transcript. */
  turnStats: boolean
  /** "Run in background" on a running command or subagent (Ctrl+B in Claude Code). agy has the key for shell
   * commands, but how its transcript records the move is not known, so it stays off there. */
  runInBackground: boolean
  /** Runs in a real terminal the app can show; the others talk to the daemon over an API and have no screen. */
  terminal: boolean
}

export const FEATURES: Record<AgentKind, Features> = {
  claude: {
    accounts: true,
    modelMenu: true,
    compact: true,
    autoCompact: true,
    remoteControl: true,
    slashCommands: true,
    subagentCards: true,
    usageMeter: true,
    turnStats: true,
    runInBackground: true,
    terminal: false
  },
  agy: {
    accounts: false,
    modelMenu: true,
    compact: true,
    autoCompact: false,
    remoteControl: false,
    slashCommands: true,
    subagentCards: true,
    usageMeter: true,
    turnStats: false,
    runInBackground: false,
    terminal: true
  },
  codex: {
    accounts: false,
    modelMenu: true,
    compact: true,
    autoCompact: true,
    remoteControl: false,
    slashCommands: true,
    subagentCards: true,
    usageMeter: true,
    turnStats: true,
    runInBackground: false,
    terminal: false
  },
  omp: {
    accounts: false,
    modelMenu: false,
    compact: false,
    autoCompact: false,
    remoteControl: false,
    slashCommands: false,
    subagentCards: true,
    usageMeter: false,
    turnStats: true,
    runInBackground: false,
    terminal: false
  }
}

/** Agent-specific behavior and feature limits shown in the app. */
export const UNSUPPORTED: Record<AgentKind, string[]> = {
  claude: [],
  omp: ['Available for regular sessions. Approvals use the session’s prompt card.'],
  codex: ['Uses workspace-write permissions and shows approvals in the chat'],
  agy: [
    'A model or effort switch also becomes Antigravity’s default for new sessions (Antigravity saves /model)',
    'No Remote Control',
    'No auto-compact window (/compact works)',
    'Accounts: runs on Antigravity’s own login',
    'The LARP tools (MCP) work from the second message on; Antigravity loads them after the first turn'
  ]
}
