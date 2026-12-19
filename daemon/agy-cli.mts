// Antigravity CLI (agy) behind AgentCli. Each session runs its own `agy acp` process (agy-acp.mts). Hooks come from a
// folder of the session's own under LARP's state dir, added with --add-dir: they report subagents and the step list.
// The chat is read from the transcript agy writes.
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import type { Session } from '../shared/protocol.ts'
import type { AgentCli, HookInfo, Launch, Role } from './agent-cli.mts'
import { connectAgy } from './agy-acp.mts'
import { followAgyAgents } from './agy-agents.mts'
import { agyLastReply, agyParser, agyTranscriptPath, isConversationId } from './agy-transcript.mts'
import { STATE } from './state.mts'
import { mainCheckout } from './git.mts'
import { APP_ID } from '../shared/brand.mts'

export interface AgyOptions {
  /** The agy executable (default ~/.local/bin/agy). */
  agy?: string
  /** agy's data folder with brain/ and conversations/ (default ~/.gemini/antigravity-cli). */
  agyData?: string
  /** Extra arguments for every agy process. */
  agyArgs?: string[]
  /** The LARP MCP server, as a stdio server entry; null or missing: none. */
  mcp?: { command: string; args: string[]; env: Record<string, string> } | null
}

export const agyPath = (o: AgyOptions): string => o.agy ?? join(homedir(), '.local/bin/agy')
const dataOf = (o: AgyOptions): string => o.agyData ?? join(homedir(), '.gemini/antigravity-cli')

/** The session's own workspace folder (passed with --add-dir): .agents/hooks.json. */
export const addDirOf = (id: string): string => join(STATE, 'agy', id)

type Payload = {
  hookEventName?: string
  conversationId?: string
  cwd?: string
  rootConversationId?: string
  fullyIdle?: boolean
  toolCall?: { id?: string; name?: string; args?: Record<string, unknown> }
}

export function agyHook(line: string): HookInfo {
  let p: Payload
  try {
    p = JSON.parse(line) as Payload
  } catch {
    return {}
  }
  const conv = typeof p.conversationId === 'string' ? p.conversationId : ''
  const root = typeof p.rootConversationId === 'string' ? p.rootConversationId : conv
  if (!conv) return {}
  const own = conv === root
  if (p.hookEventName === 'SessionStart') return own ? { agentId: conv } : { child: conv }
  // A subagent's own Stop says little: its background command may still run and its answer is still to come.
  // fullyIdle is about the whole tree, whichever conversation stopped.
  if (p.hookEventName === 'Stop') return { ...(typeof p.fullyIdle === 'boolean' ? { idle: p.fullyIdle } : {}), ...(own && p.cwd ? { cwd: p.cwd } : {}) }
  // The task list, live: agy writes the transcript row before its tools run, but the hook is quicker still.
  if (p.hookEventName === 'PreToolUse' && own && p.toolCall?.name === 'update_steps' && p.toolCall.args)
    return {
      items: [{ k: 'tool', id: `hook:${p.toolCall.id ?? ''}`, at: '', name: 'update_steps', tool: 'update_steps', summary: '', args: p.toolCall.args }]
    }
  return {}
}

/** Absolute paths a brief names (`/srv/repo/docs`, `~/notes/x.md`), with ~ expanded and trailing punctuation cut. */
export function briefPaths(text: string | null | undefined, home = homedir()): string[] {
  const out: string[] = []
  for (const m of (text ?? '').matchAll(/(?:^|[\s"'`(\[<])((?:~\/|\/)[^\s"'`)\]>]+)/g)) {
    const p = m[1].replace(/[.,:;!?]+$/, '').replace(/\/+$/, '')
    if (p) out.push(p.startsWith('~/') ? join(home, p.slice(2)) : p)
  }
  return out
}

/**
 * The folders and files an agy session may read without asking: its own folder, the repo's main checkout when it
 * runs in a worktree, the folders its role adds, and the ones its brief names that exist. agy asks before reading a
 * file it counts as sensitive even inside the workspace (a worktree's `.git` file, `.env`), and in auto mode that
 * stopped helpers on their first look around. Never `/`, the home folder or a folder above it.
 */
export function agyReadable(o: { dir: string; main: string | null; addDirs: string[]; brief: string[] }, home = homedir(), exists = existsSync): string[] {
  const all = [o.dir, o.main, ...o.addDirs, ...o.brief.filter((p) => exists(p))]
  const out: string[] = []
  for (const p of all) {
    if (!p) continue
    const abs = resolve(p)
    if (abs === sep || `${home}${sep}`.startsWith(`${abs}${sep}`)) continue
    if (!out.includes(abs)) out.push(abs)
  }
  return out
}

/** Writes the --add-dir folder with the session's hooks. */
async function writeHooks(s: Session): Promise<string> {
  const addDir = addDirOf(s.id)
  await mkdir(join(addDir, '.agents'), { recursive: true })
  const hookFile = join(STATE, `${s.id}.hooks.jsonl`)
  const hook = { type: 'command', command: `{ tr -d '\\n'; echo; } >> '${hookFile}'`, timeout: 5 }
  // Keyed by a name of its own, as agy's hooks.json has it.
  const hooks = { [APP_ID]: { SessionStart: [hook], Stop: [hook], PreToolUse: [{ matcher: 'update_steps', hooks: [hook] }] } }
  await writeFile(join(addDir, '.agents', 'hooks.json'), JSON.stringify(hooks, null, 1))
  // Sessions from before ACP have the MCP server in this folder too; it would run twice.
  await rm(join(addDir, '.agents', 'mcp_config.json'), { force: true })
  return addDir
}

export function agyCli(o: AgyOptions): AgentCli {
  const path = (s: Session): string | null => (s.agentId ? agyTranscriptPath(dataOf(o), s.agentId) : null)
  const open = async (s: Session, role: Role | null | undefined, model: string | null, effort: string | null, resumeId: string | null): Promise<Launch> => {
    const bypass = role?.mode === 'bypassPermissions'
    const args = [
      ...(o.agyArgs ?? []),
      ...[await writeHooks(s), ...(role?.addDirs ?? [])].flatMap((d) => ['--add-dir', d]),
      ...(bypass ? ['--dangerously-skip-permissions'] : [])
    ]
    const main = s.worktree?.repo ?? (await mainCheckout(s.dir).catch(() => null))
    const readable = agyReadable({ dir: s.dir, main, addDirs: role?.addDirs ?? [], brief: briefPaths(s.prompt) })
    // The session id goes in too: the server names its caller with it (archive_self, ask_lead), whatever agy passes on.
    const mcpServers = o.mcp
      ? [{ name: APP_ID, command: o.mcp.command, args: o.mcp.args, env: Object.entries({ ...o.mcp.env, LARP_SESSION: s.id }).map(([name, value]) => ({ name, value })) }]
      : []
    return {
      open: (env, notify) =>
        connectAgy(s, env, notify, {
          command: agyPath(o),
          args,
          mcpServers,
          resumeId,
          model,
          effort,
          mode: s.claudeMode ?? role?.mode ?? null,
          bypass,
          readable,
          rules: role?.prompt?.text.trim() || null,
          first: resumeId ? null : s.prompt || null
        })
    }
  }
  return {
    kind: 'agy',
    // A session that stopped before its first prompt starts anew and keeps its model.
    start: (s, { model, effort, role }) => open(s, role, model ?? s.live?.model ?? null, effort, null),
    async resume(s, role) {
      const file = path(s)
      // agy makes the conversation id at the start and the transcript with the first prompt.
      if (!file || !existsSync(file)) return null
      return open(s, role, s.live?.model || null, s.live?.effort ?? null, s.agentId!)
    },
    transcriptPath: path,
    parser: (p) => agyParser({ sidechain: p?.sidechain }),
    lastReply: (s, raw) => agyLastReply(path(s), raw),
    // Counted from the hooks (SessionStart and Stop of each subagent conversation).
    runningAgents: async () => null,
    followAgents: (s, onItems) => followAgyAgents(dataOf(o), () => s.agentId ?? null, onItems),
    // Only a subagent of this session: agy lists them in brain/<parent>/.system_generated/subagents/.
    agentFile: (s, agentId) =>
      s.agentId && isConversationId(agentId) && existsSync(join(dataOf(o), 'brain', s.agentId, '.system_generated', 'subagents', `${agentId}.json`))
        ? agyTranscriptPath(dataOf(o), agentId)
        : null,
    hookFile: (s) => join(STATE, `${s.id}.hooks.jsonl`),
    readHook: agyHook,
    // agy's prompt call runs until its subagents and background commands are done, so its state is the status.
    status: (sig) => (sig.pending ? 'attention' : sig.state === 'working' ? 'working' : sig.state === 'idle' ? 'waiting' : null),
    files: (s) => [...['status', 'agy-settings.json', 'hooks.jsonl', 'line.json'].map((f) => join(STATE, `${s.id}.${f}`)), addDirOf(s.id)]
  }
}
