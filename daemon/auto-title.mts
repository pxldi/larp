// One title call: the claude CLI in print mode on a small model, with the session's account (its config dir), in an
// empty folder of LARP's own, with nothing of the user's setup and nothing saved (see titleArgs). Any failure,
// a timeout included, gives null, and the session keeps the name it has.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { cleanTitle, parseTitleOutput, titleArgs, titleInput, TITLE_TIMEOUT_MS, type TitleOutput } from '../shared/auto-title.mts'
import { type Account, expandHome } from '../shared/accounts.mts'

export interface TitleCall {
  /** The claude executable. */
  claude: string
  /** CLAUDE_CONFIG_DIR, or null for ~/.claude (then the variable stays unset, see sessionConfigDir). */
  configDir: string | null
  message: string
  /** The folder it runs in: empty, so no project settings or CLAUDE.md apply. */
  cwd: string
  timeoutMs?: number
}

/** The environment of a title call: none of the daemon's Claude, Anthropic, Electron or LARP variables, and the account's config dir. */
export function titleEnv(base: NodeJS.ProcessEnv, configDir: string | null): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(base))
    if (v != null && !/^(CLAUDE|ANTHROPIC_|ELECTRON_|LARP_|WUSEL_)/.test(k) && k !== 'NODE_OPTIONS') env[k] = v
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir
  return env
}

export async function askTitle(c: TitleCall): Promise<{ title: string | null; out: TitleOutput | null }> {
  const out = await oneShot({ claude: c.claude, configDir: c.configDir, cwd: c.cwd, args: titleArgs(), input: titleInput(c.message), timeoutMs: c.timeoutMs ?? TITLE_TIMEOUT_MS })
  return { title: out ? cleanTitle(out.text) : null, out }
}

/**
 * One `claude -p` call in an empty folder of LARP's own, on an account's config dir, the input on stdin. Any
 * failure, a timeout included, gives null. Shared by the titles and the model choice's classifier.
 */
export async function oneShot(c: { claude: string; configDir: string | null; cwd: string; args: string[]; input: string; timeoutMs: number }): Promise<TitleOutput | null> {
  await mkdir(c.cwd, { recursive: true })
  return new Promise((ok) => {
    let stdout = ''
    let done = false
    const finish = (out: TitleOutput | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      ok(out)
    }
    const p = spawn(c.claude, c.args, { cwd: c.cwd, env: titleEnv(process.env, c.configDir), stdio: ['pipe', 'pipe', 'ignore'] })
    const timer = setTimeout(() => {
      p.kill('SIGKILL')
      finish(null)
    }, c.timeoutMs)
    p.on('error', () => finish(null))
    p.stdout.on('data', (d: Buffer) => {
      if (stdout.length < 1_000_000) stdout += d.toString()
    })
    p.on('close', (code) => finish(code === 0 ? parseTitleOutput(stdout) : null))
    p.stdin.on('error', () => {})
    p.stdin.end(c.input)
  })
}

/**
 * The config dir a session without a Claude Code login of its own (agy) asks with: the first account that is
 * signed in (it has .credentials.json). Undefined when there is none: such a session gets no title.
 */
export function signedInDir(accounts: Account[], home = homedir()): string | null | undefined {
  for (const a of accounts) {
    const dir = expandHome(a.configDir, home)
    if (existsSync(join(dir, '.credentials.json'))) return dir === join(home, '.claude') ? null : dir
  }
  return undefined
}
