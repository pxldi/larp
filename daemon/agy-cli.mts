// Antigravity CLI (agy) behind AgentCli. agy picks the conversation id itself with the first prompt, so a
// session learns it from the status line or the SessionStart hook. Per process it takes settings only through
// --settings (status line, OSC 9 notifications, trusted folders); hooks and MCP servers it reads from a
// workspace's .agents/ folder, so each session gets its own folder under LARP's state dir, added with
// --add-dir. The status comes from the status line (agent_state, tool_confirmation_pending), OSC 9 ("needs tool
// confirmation", "ready for input"), a prompt on the screen, and the subagents the hooks report.
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { agyModeArgs } from '../shared/helpers.mts'
import type { Session, Status } from '../shared/protocol.ts'
import { readAgyScreen } from '../shared/agy-screen.mts'
import type { AgentCli, HookInfo, Role, Signals } from './agent-cli.mts'
import type { AgyLine } from './agy-line.mts'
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

/** The session's own workspace folder (passed with --add-dir): .agents/hooks.json and .agents/mcp_config.json. */
export const addDirOf = (id: string): string => join(STATE, 'agy', id)

/** The status from what agy shows; null keeps the one there is. */
export function agyStatus(sig: Signals, current: Status): Status | null {
  if (sig.pending || sig.prompt || sig.osc === 'attention') return 'attention'
  if (sig.state === 'working' || sig.state === 'tool_use') return 'working'
  // Idle ends a turn only once one ran here: the conversation exists from the start of the first turn
  // (SessionStart), a moment before the status line says working, and a new session must not look done then.
  const over = sig.osc === 'ready' || (sig.state === 'idle' && sig.started && current !== 'new')
  // A subagent still at work keeps the turn going, even with the lead agent idle.
  if (sig.children > 0) return over || current === 'working' ? 'working' : null
  return over ? 'waiting' : null
}

export function agyOsc(text: string): Signals['osc'] {
  if (/needs (tool )?confirmation/i.test(text)) return 'attention'
  if (/ready for input/i.test(text)) return 'ready'
  return null
}

type Payload = {
  hookEventName?: string
  conversationId?: string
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
  if (p.hookEventName === 'Stop') return typeof p.fullyIdle === 'boolean' ? { idle: p.fullyIdle } : {}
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

/**
 * Writes what one agy process needs: --settings file and the --add-dir folder with hooks and the MCP server.
 * `model`: the model to come back with on a resume. agy resumes on its global default (settings.json `model`,
 * which /model in any agy session rewrites), so the one this session last ran goes in its own settings.
 */
async function prepare(s: Session, o: AgyOptions, model?: string | null, role?: Role | null): Promise<{ settings: string; addDir: string }> {
  const addDir = addDirOf(s.id)
  await mkdir(join(addDir, '.agents'), { recursive: true })
  const hookFile = join(STATE, `${s.id}.hooks.jsonl`)
  const hook = { type: 'command', command: `{ tr -d '\\n'; echo; } >> '${hookFile}'`, timeout: 5 }
  // Keyed by a name of its own, as agy's hooks.json has it.
  const hooks = { [APP_ID]: { SessionStart: [hook], Stop: [hook], PreToolUse: [{ matcher: 'update_steps', hooks: [hook] }] } }
  await writeFile(join(addDir, '.agents', 'hooks.json'), JSON.stringify(hooks, null, 1))
  // The session id goes in too: the server names its caller with it (archive_self, ask_lead), whatever agy passes on.
  const mcp = o.mcp ? { [APP_ID]: { ...o.mcp, env: { ...o.mcp.env, LARP_SESSION: s.id } } } : {}
  await writeFile(join(addDir, '.agents', 'mcp_config.json'), JSON.stringify({ mcpServers: mcp }, null, 1))
  const line = join(STATE, `${s.id}.line.json`)
  const main = s.worktree?.repo ?? (await mainCheckout(s.dir).catch(() => null))
  const readable = agyReadable({ dir: s.dir, main, addDirs: role?.addDirs ?? [], brief: briefPaths(s.prompt) })
  const settings = {
    statusLine: { type: 'command', command: `'${process.execPath}' --no-warnings '${join(import.meta.dirname, 'agy-line.mts')}' '${line}'` },
    notifications: true,
    // The folder the session was started in, and its own: an untrusted folder makes agy run the first prompt
    // with the hook folder as its only workspace, before the trust question is answered.
    trustedWorkspaces: [s.dir, addDir],
    // Rules of this process only: --settings is never saved, so agy's own settings.json stays as the user has it.
    permissions: { allow: readable.map((p) => `read_file(${p})`) },
    ...(model ? { model } : {})
  }
  const file = join(STATE, `${s.id}.agy-settings.json`)
  await writeFile(file, JSON.stringify(settings))
  return { settings: file, addDir }
}

export function agyCli(o: AgyOptions): AgentCli {
  const path = (s: Session): string | null => (s.agentId ? agyTranscriptPath(dataOf(o), s.agentId) : null)
  const base = async (s: Session, role?: Role | null, model?: string | null): Promise<string[]> => {
    const { settings, addDir } = await prepare(s, o, model, role)
    return [
      ...(o.agyArgs ?? []),
      '--settings',
      settings,
      '--add-dir',
      addDir,
      ...(role?.addDirs ?? []).flatMap((d) => ['--add-dir', d]),
      // A helper's permission mode, as close as agy has it (agyModeArgs).
      ...agyModeArgs(role?.mode)
    ]
  }
  return {
    kind: 'agy',
    async start(s, { model, effort, role }) {
      const args = await base(s, role)
      if (model) args.push('--model', model)
      if (effort) args.push('--effort', effort)
      // agy takes no appended system prompt: a helper's rules go before its brief in the first prompt.
      const first = role?.prompt && s.prompt ? `${role.prompt.text.trim()}\n\n---\n\n${s.prompt}` : s.prompt
      if (first) args.push('-i', first)
      return { command: agyPath(o), args, env: {} }
    },
    async resume(s, role) {
      if (!s.agentId) return null
      // The status line's model name ("Gemini 4 Hydrogen (Low)") is what agy keeps in settings.json itself.
      const model = s.live?.modelName || null
      return { command: agyPath(o), args: [...(await base(s, role, model)), '--conversation', s.agentId], env: {} }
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
    readScreen: readAgyScreen,
    readLine(json, s) {
      const j = (json ?? {}) as Partial<AgyLine>
      const now = j.workspace?.current_dir ?? null
      const size = j.context_window?.context_window_size ?? 0
      const used = j.context_window?.used_percentage ?? 0
      return {
        cwd: now && now !== s.dir ? now : null,
        agentId: j.conversation_id || null,
        state: j.agent_state ?? null,
        pending: j.tool_confirmation_pending === true,
        live: j.model?.id
          ? {
              model: j.model.id,
              modelName: j.model.id,
              effort: j.model.effort ?? null,
              context: Math.round((size * used) / 100 / 1000) * 1000,
              window: size
            }
          : null
      }
    },
    hookFile: (s) => join(STATE, `${s.id}.hooks.jsonl`),
    readHook: agyHook,
    status: agyStatus,
    osc: agyOsc,
    files: (s) => [...['status', 'agy-settings.json', 'hooks.jsonl', 'line.json'].map((f) => join(STATE, `${s.id}.${f}`)), addDirOf(s.id)]
  }
}
