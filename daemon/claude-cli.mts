// Claude Code behind AgentCli: LARP picks the session id (--session-id), hooks given with --settings write the
// status file, the status line keeps a copy of Claude Code's JSON, and the transcript is
// <config dir>/projects/<dir>/<id>.jsonl.
import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Session, Status } from '../shared/protocol.ts'
import { readScreen } from '../shared/screen.mts'
import { hookItems } from '../shared/tasks.mts'
import type { AgentCli, Role } from './agent-cli.mts'
import { agentFile, agentTails, followAgents, runningAgents } from './agents.mts'
import { STATE } from './state.mts'
import { VOICE_SETTINGS, voiceEnv, writeVoiceEditor } from './voice.mts'
import { claudeParser, lastReply, transcriptPath } from './transcript.mts'

/** The daemon options Claude Code sessions start with (read at every start, so a config change applies). */
export interface ClaudeOptions {
  claude: string
  remoteControl: boolean
  /** Extra arguments for every claude process (e.g. --model). */
  args: string[]
  /** Extra environment for every claude process. */
  env?: Record<string, string>
  /** Auto-compact window (tokens) for every claude process; null = Claude Code's default. */
  autoCompactWindow: number | null
  /** Dictation from the chat view (config.json `voice`, read at every start; unset: off). */
  voice?: () => Promise<boolean>
}

const HOME_CLAUDE = join(homedir(), '.claude')

/** The status line command from the user's own Claude settings of that config dir (LARP chains it). */
async function userStatusLine(configDir: string | null | undefined): Promise<string | null> {
  try {
    const j = JSON.parse(await readFile(join(configDir ?? HOME_CLAUDE, 'settings.json'), 'utf8')) as { statusLine?: { type?: string; command?: string } }
    return j.statusLine?.type === 'command' && j.statusLine.command ? j.statusLine.command : null
  } catch {
    return null
  }
}

/**
 * The PreToolUse/PostToolUse status hook: a call means Claude works. A subagent's calls fire these hooks too, with
 * its agent_id in the payload. A background agent works on after Claude's turn ended (Stop wrote "waiting"), so
 * its calls must not make the session look busy again; they only end an "attention" (a prompt inside it answered).
 */
/**
 * A status hook that keeps its payload first (UserPromptSubmit, Stop): who started a turn is read from these
 * (shared/turn-origin.mts). One command, so the payload is in place before the daemon sees the new status.
 */
export const keepHookCommand = (keep: string, status: string, st: Status): string =>
  `cat > '${keep}.tmp' && mv '${keep}.tmp' '${keep}'; printf ${st} > '${status}'`

export const callHookCommand = (file: string): string =>
  `if grep -q '"agent_id":"[^"]*","agent_type"'; then [ "$(cat '${file}' 2>/dev/null)" = attention ] || exit 0; fi; printf working > '${file}'`

const STATUS_HOOK = join(import.meta.dirname, 'status-hook.mts')

/** Windows: a status hook in exec form, so it runs without a shell (see status-hook.mts). */
export const execHook = (...args: string[]): { type: 'command'; command: string; args: string[] } => ({
  type: 'command',
  command: process.execPath,
  args: ['--no-warnings', STATUS_HOOK, ...args]
})

/**
 * Windows: the status line, which has no exec form, as one command that Git Bash and PowerShell both run. Forward
 * slashes, since bash eats backslashes; double quotes, which both read alike for paths. PowerShell cannot start a
 * quoted program path, so a node in a folder with spaces is called by name.
 */
export const lineCommand = (cfg: string, node = process.execPath): string => {
  const fwd = (p: string): string => p.replace(/\\/g, '/')
  const exe = /\s/.test(node) ? 'node' : fwd(node)
  return `${exe} --no-warnings "${fwd(STATUS_HOOK)}" line "${fwd(cfg)}"`
}

/** Hooks for exactly this claude process: they write its status into a file the daemon watches. */
async function settings(s: Session, o: ClaudeOptions, role: Role | null | undefined, voice: boolean): Promise<string> {
  const id = s.id
  const file = join(STATE, `${id}.status`)
  const win = process.platform === 'win32'
  const callHook = [{ hooks: [win ? execHook('call', file) : { type: 'command', command: callHookCommand(file) }] }]
  const keep = (name: string, st: Status) => {
    const kept = join(STATE, `${id}.${name}.json`)
    return [{ hooks: [win ? execHook('keep', kept, file, st) : { type: 'command', command: keepHookCommand(kept, file, st) }] }]
  }
  const path = join(STATE, `${id}.settings.json`)
  // Notification fires for permission prompts and questions, but also when a session just sits idle
  // ("Claude is waiting for your input"); only the former need me.
  const notify = [
    {
      hooks: [
        win
          ? execHook('notify', file)
          : {
              type: 'command',
              command: `if grep -qi 'waiting for your input'; then printf waiting > '${file}'; else printf attention > '${file}'; fi`
            }
      ]
    }
  ]
  // The status line: Claude Code hands it model, effort and context as JSON on every update. Keep a copy
  // for LARP, then run the user's own status line on it, so the terminal looks as always.
  const line = join(STATE, `${id}.line.json`)
  const own = await userStatusLine(s.configDir)
  const lineCfg = join(STATE, `${id}.statusline.json`)
  if (win) await writeFile(lineCfg, JSON.stringify({ line, own }))
  const statusLine = {
    type: 'command',
    command: win ? lineCommand(lineCfg) : `cat > '${line}.tmp' && mv '${line}.tmp' '${line}'${own ? `; ${own} < '${line}'` : ''}`
  }
  // Only this process: Claude Code reads autoCompactWindow from --settings, nothing goes to my own settings.
  const window = role?.window ?? o.autoCompactWindow
  const compact = window ? { autoCompactWindow: window } : {}
  // Claude Code writes the transcript in batches, so the task list comes live from this hook (one JSON line per call).
  const tasks = join(STATE, `${id}.tasks.jsonl`)
  const taskHook = {
    matcher: 'TaskCreate|TaskUpdate|TodoWrite',
    hooks: [win ? execHook('task', tasks) : { type: 'command', command: `{ tr -d '\\n'; echo; } >> '${tasks}'` }]
  }
  const cmd = (command: string) => [{ hooks: [{ type: 'command', command }] }]
  const r = role?.hooks ?? {}
  const hooks = {
    // What a role's hook prints here goes into that turn's context (the manager's changed soul).
    UserPromptSubmit: [...keep('prompt', 'working'), ...(r.promptSubmit ? cmd(r.promptSubmit) : [])],
    // A helper's gated commands: the hook asks the daemon and exits 2 (blocked, message to Claude) while the gate is shut.
    PreToolUse: [...callHook, ...(r.gate ? [{ matcher: 'Bash', hooks: [{ type: 'command', command: r.gate, timeout: 15 }] }] : [])],
    PostToolUse: [...callHook, taskHook],
    Notification: notify,
    Stop: keep('stop', 'waiting'),
    // A lead's compaction keeps the user's approvals and the plan; afterwards the roster comes back (both say nothing without helpers).
    ...(r.preCompact ? { PreCompact: cmd(r.preCompact) } : {}),
    ...(r.afterCompact ? { SessionStart: [{ matcher: 'compact', hooks: [{ type: 'command', command: r.afterCompact }] }] } : {})
  }
  // The crew's notes folder goes in as a workspace folder here, not with --add-dir: Claude Code asks about every
  // --add-dir folder it has not seen in that session, and the dialog's default answer "No, exit" ends the process.
  const dirs = role?.addDirs.length ? { permissions: { additionalDirectories: role.addDirs } } : {}
  // Dictation from the chat view drives Claude Code's voice mode (see voice.mts).
  const dictation = voice ? { voice: VOICE_SETTINGS } : {}
  await writeFile(path, JSON.stringify({ hooks, statusLine, ...compact, ...dirs, ...dictation }))
  return path
}

type ClaudeLine = {
  model?: { id?: string; display_name?: string }
  effort?: { level?: string }
  context_window?: { context_window_size?: number; current_usage?: Record<string, number> | null }
  workspace?: { current_dir?: string }
  cwd?: string
}

/**
 * The role's prompt file and permission mode. On resume too: after a compaction Claude Code renders the
 * prompt from these flags, and a resumed helper must not fall back to the account's default mode. They come
 * after config.json's `args`, so a helper's mode wins over a --permission-mode there. The role's folders go
 * into the --settings file (see settings()).
 */
export function roleArgs(role: Role | null | undefined): string[] {
  if (!role) return []
  return [
    ...(role.prompt ? ['--append-system-prompt-file', role.prompt.file] : []),
    ...(role.mode ? ['--permission-mode', role.mode] : []),
    // The manager: `--tools ""` takes all built-in tools away; its own MCP tools need no click (daemon/manager.mts).
    ...(role.tools ? ['--tools', role.tools.join(',')] : []),
    ...(role.allowedTools?.length ? ['--allowedTools', role.allowedTools.join(',')] : []),
    // Without ToolSearch (a built-in) every tool of the user's MCP servers is loaded up front: 214k tokens on the
    // first turn with one real config, 7.8k with only LARP's server.
    ...(role.strictMcp ? ['--strict-mcp-config'] : [])
  ]
}

/** A role's own model and effort (the manager's): on resume too, since `claude --resume` starts on the default model. */
const roleModel = (role: Role | null | undefined): string[] => [...(role?.model ? ['--model', role.model] : []), ...(role?.effort ? ['--effort', role.effort] : [])]

/**
 * A session Auto model choice started: `claude --resume` would come back on the default model, so it gets the model
 * and effort it last ran on (its status line's, which follows /model and an escalation), else the pick's.
 */
export function pickModel(s: Pick<Session, 'pick' | 'live' | 'escalation'>): string[] {
  if (!s.pick || s.pick.agent !== 'claude') return []
  const done = s.escalation?.state === 'done' && s.escalation.how === 'switch' ? s.escalation : null
  const model = s.live?.model || done?.model || s.pick.model
  const effort = s.live?.effort ?? done?.effort ?? s.pick.effort
  return [...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])]
}

export function claudeCli(o: ClaudeOptions): AgentCli {
  const remoteArgs = (s: Session): string[] => {
    if (!o.remoteControl) return []
    s.remote = s.name
    return ['--remote-control', s.name]
  }
  const path = (s: Session): string => transcriptPath(s.dir, s.id, s.configDir)
  /** Voice mode and the editor that hands a dictated prompt to the chat view, only with the switch on. */
  const voice = async (s: Session): Promise<{ on: boolean; env: Record<string, string> }> => {
    // Off on Windows for now: the editor it hands Claude Code is a sh script (voice.mts).
    const on = process.platform !== 'win32' && (await o.voice?.()) === true
    s.voice = on
    if (!on) return { on, env: o.env ?? {} }
    await writeVoiceEditor()
    return { on, env: { ...o.env, ...voiceEnv(s.id, process.env) } }
  }
  return {
    kind: 'claude',
    async start(s, { model, effort, role }) {
      s.compactAt = role?.window ?? o.autoCompactWindow
      const args = ['--session-id', s.id, '--name', s.name]
      if (role?.model || role?.effort) args.push(...roleModel(role))
      else {
        if (model) args.push('--model', model)
        if (effort) args.push('--effort', effort)
      }
      const v = await voice(s)
      args.push('--settings', await settings(s, o, role, v.on), ...remoteArgs(s), ...roleArgs(role))
      // Options such as --mcp-config take several values, so without the -- a prompt after one is read as a value.
      if (s.prompt) args.push('--', s.prompt)
      return { command: o.claude, args: [...o.args, ...args], env: v.env }
    },
    async resume(s, role) {
      s.compactAt = role?.window ?? o.autoCompactWindow
      const v = await voice(s)
      const args = ['--resume', s.id, '--name', s.name, ...(role?.model || role?.effort ? roleModel(role) : pickModel(s)), '--settings', await settings(s, o, role, v.on), ...remoteArgs(s), ...roleArgs(role)]
      return { command: o.claude, args: [...o.args, ...args], env: v.env }
    },
    transcriptPath: path,
    parser: (opts) => claudeParser(opts),
    lastReply: (s, raw) => lastReply(path(s), raw),
    runningAgents: (s) => runningAgents(s.dir, s.id, s.configDir),
    followAgents: (s, onItems) => followAgents(s.dir, s.id, onItems, s.configDir),
    agentFile: (s, agentId) => agentFile(s.dir, s.id, agentId, s.configDir),
    agentTails: (s) => agentTails(s.dir, s.id, s.configDir),
    readScreen,
    readLine(json, s) {
      const j = (json ?? {}) as ClaudeLine
      const now = j.workspace?.current_dir ?? j.cwd ?? null
      const u = j.context_window?.current_usage ?? {}
      return {
        cwd: now && now !== s.dir ? now : null,
        live: {
          model: j.model?.id ?? '',
          modelName: j.model?.display_name ?? '',
          effort: j.effort?.level ?? null,
          context: Math.round(((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)) / 1000) * 1000,
          window: j.context_window?.context_window_size ?? 0
        }
      }
    },
    hookFile: (s) => join(STATE, `${s.id}.tasks.jsonl`),
    readHook: (line) => ({ items: hookItems(line) }),
    files: (s) => [`${s.id}.status`, `${s.id}.settings.json`, `${s.id}.tasks.jsonl`, `${s.id}.prompt.json`, `${s.id}.stop.json`, `${s.id}.statusline.json`].map((f) => join(STATE, f))
  }
}
