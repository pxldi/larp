// Tool calls in plain words, in the past tense, as the chat's rows and summary lines show them. Claude Code's and
// Antigravity's tool names share this one table; a name it lacks is split into words.

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** "getJiraIssue" -> "get jira issue", "view_file" -> "view file". */
export const words = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

const cap = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s)

/** A row shows its call's argument after the phrase ("Ran npm test", "Read week.ts"), so those stay short. */
const PHRASES: Record<string, string> = {
  Bash: 'Ran',
  BashOutput: "Read a command's output",
  KillShell: 'Stopped a command',
  Monitor: 'Watched a command',
  Read: 'Read',
  NotebookRead: 'Read',
  Write: 'Wrote',
  Edit: 'Edited',
  MultiEdit: 'Edited',
  NotebookEdit: 'Edited',
  Grep: 'Searched for',
  Glob: 'Looked for files',
  LS: 'Listed',
  WebSearch: 'Searched the web',
  WebFetch: 'Read a web page',
  ToolSearch: 'Loaded tools',
  AskUserQuestion: 'Asked you a question',
  ExitPlanMode: 'Proposed a plan',
  EnterPlanMode: 'Started planning',
  TodoWrite: 'Updated the task list',
  TaskCreate: 'Updated the task list',
  TaskUpdate: 'Updated the task list',
  TaskList: 'Checked the task list',
  TaskGet: 'Checked a task',
  TaskOutput: "Read a subagent's output",
  TaskStop: 'Stopped a background task',
  Agent: 'Started a subagent',
  Task: 'Started a subagent',
  SendMessage: 'Sent a message',
  EnterWorktree: 'Entered a worktree',
  ExitWorktree: 'Left the worktree',
  ScheduleWakeup: 'Scheduled a wake-up',
  CronCreate: 'Scheduled a task',
  CronDelete: 'Removed a scheduled task',
  CronList: 'Listed the scheduled tasks',
  ListMcpResourcesTool: 'Listed MCP resources',
  ReadMcpResourceTool: 'Read an MCP resource',
  SlashCommand: 'Ran a command',
  advisor: 'Asked the advisor',
  // Antigravity's own names, where daemon/agy-transcript.mts does not map them to Claude Code's.
  update_steps: 'Updated the task list',
  send_message: 'Sent a message',
  schedule: 'Scheduled a wake-up',
  manage_task: 'Checked a task'
}

/** An MCP tool as "<server>: <tool in words>", from Claude Code's mcp__server__tool or agy's call_mcp_tool. */
function mcp(tool: string, args: Record<string, unknown>): string | null {
  if (tool === 'call_mcp_tool') {
    const server = str(args.ServerName)
    const name = str(args.ToolName).replace(new RegExp(`^${server.replace(/\W/g, '\\$&')}_`), '')
    return server ? `${server}: ${words(name)}` : cap(words(name) || 'used an MCP tool')
  }
  // mcp__claude_ai_Atlassian_MCP__getJiraIssue, mcp__plugin_cloudflare_cloudflare__docs, mcp__<uuid>__batch
  const m = tool.match(/^mcp__(?:claude_ai_)?(.+?)(?:_MCP)?__(.+)$/)
  if (!m) return null
  const server = m[1].replace(/^plugin_([^_]+)_.*$/, '$1')
  if (/^[0-9a-f]{8}-/.test(server)) return `MCP: ${words(m[2])}`
  return `${server.replace(/_/g, ' ')}: ${words(m[2])}`
}

/** The same phrase for a call that has not finished yet; tools missing here keep the past tense. */
const RUNNING: Record<string, string> = {
  Bash: 'Running',
  Monitor: 'Watching a command',
  Read: 'Reading',
  NotebookRead: 'Reading',
  Write: 'Writing',
  Edit: 'Editing',
  MultiEdit: 'Editing',
  NotebookEdit: 'Editing',
  Grep: 'Searching for',
  Glob: 'Looking for files',
  LS: 'Listing',
  WebSearch: 'Searching the web',
  WebFetch: 'Reading a web page',
  Agent: 'Running a subagent',
  Task: 'Running a subagent',
  SlashCommand: 'Running a command',
  advisor: 'Asking the advisor'
}

/** What a tool call did, starting with a capital: "Asked you a question", "Atlassian: get jira issue".
 * With `running`, what it is doing: "Running", "Reading". */
export function toolPhrase(tool: string, args: Record<string, unknown> = {}, running = false): string {
  if (tool === 'Skill') return running ? `Using the ${str(args.skill) || 'a'} skill` : `Used the ${str(args.skill) || 'a'} skill`
  return mcp(tool, args) ?? (running ? RUNNING[tool] : undefined) ?? PHRASES[tool] ?? cap(words(tool))
}

const base = (p: unknown): string => str(p).split('/').pop() || str(p)
const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
/** The first line of a command, without the `cd <dir> &&` or `cd <dir>;` in front that says nothing. */
const command = (c: string): string => c.trim().split('\n')[0].replace(/^(cd\s+\S+\s*(&&|;)\s*)+/, '')

/**
 * One call as a subagent card's activity line: the phrase plus what it works on, in one short line ("Reading
 * stock.ts", "Searching for vitest"). A command reads as Claude's own description of it when it has one.
 */
export function activity(tool: string, args: Record<string, unknown> = {}, running = false): string {
  const p = toolPhrase(tool, args, running)
  switch (tool) {
    case 'Bash': {
      const what = str(args.description).trim().split('\n')[0]
      if (what) return cut(what, 120)
      const cmd = command(str(args.command))
      return cmd ? `${p} ${cut(cmd, 80)}` : running ? 'Running a command' : 'Ran a command'
    }
    case 'Read':
    case 'NotebookRead':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit': {
      const f = base(args.file_path ?? args.notebook_path)
      return f ? `${p} ${f}` : p
    }
    case 'Grep':
    case 'Glob': {
      const pat = str(args.pattern).trim()
      return pat ? `${p} ${cut(pat, 60)}` : p
    }
    case 'WebSearch': {
      const q = str(args.query).trim()
      return q ? `${p} for ${cut(q, 80)}` : p
    }
    case 'WebFetch':
      try {
        return `${running ? 'Reading' : 'Read'} ${new URL(str(args.url)).host}`
      } catch {
        return p
      }
    case 'Agent':
    case 'Task': {
      const d = str(args.description).trim()
      return d ? `${p}: ${cut(d, 80)}` : p
    }
  }
  return p
}

/** The phrase inside a sentence: lower-case, except where it starts with an MCP server's name. */
export function toolPhraseInline(tool: string, args: Record<string, unknown> = {}): string {
  const p = toolPhrase(tool, args)
  return mcp(tool, args) ? p : p[0].toLowerCase() + p.slice(1)
}

/** A tool's name in words, for the working line's "Using …": "Atlassian: get jira issue", "view file". */
export const toolWords = (tool: string, args: Record<string, unknown> = {}): string => mcp(tool, args) ?? words(tool)
