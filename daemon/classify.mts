// The model choice's classifier call (shared/model-choice.mts): one `claude -p` on a small model with the same flags
// as the title call, on an account's config dir, in an empty folder of LARP's own. It reads the brief, a few facts
// from the folder's file names (never their contents) and the user's own history lines. It knows nothing of
// sessions, so another start step (asking before a start) can call it too. Any failure gives null.
import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { oneShotArgs } from '../shared/auto-title.mts'
import { CLASSIFY_MODEL, CLASSIFY_SYSTEM, CLASSIFY_TIMEOUT_MS, classifyInput, type Classified, parseClassified, type RepoSignals, signalsFrom } from '../shared/model-choice.mts'
import { oneShot } from './auto-title.mts'

export interface ClassifyCall {
  claude: string
  /** CLAUDE_CONFIG_DIR, or null for ~/.claude. */
  configDir: string | null
  brief: string
  signals: RepoSignals | null
  history: string[]
  cwd: string
  timeoutMs?: number
  model?: string
}

export interface ClassifyResult {
  result: Classified | null
  usd: number | null
  model: string | null
}

export async function classify(c: ClassifyCall): Promise<ClassifyResult> {
  const out = await oneShot({
    claude: c.claude,
    configDir: c.configDir,
    cwd: c.cwd,
    args: oneShotArgs(CLASSIFY_SYSTEM, c.model ?? CLASSIFY_MODEL),
    input: classifyInput({ brief: c.brief, signals: c.signals, history: c.history }),
    timeoutMs: c.timeoutMs ?? CLASSIFY_TIMEOUT_MS
  })
  return { result: out ? parseClassified(out.text) : null, usd: out?.usd ?? null, model: out?.model ?? null }
}

const SKIP = new Set(['node_modules', '.git', '.hg', 'dist', 'build', 'out', 'target', '.venv', 'venv', '__pycache__', '.next', '.cache', 'vendor', '.godot', 'Library', 'obj', 'bin'])
const WALK_MAX = 20_000

/** File names in a folder: git's list when it is a repository, else a bounded walk that skips build and package folders. */
export async function repoSignals(dir: string, timeoutMs = 3000): Promise<RepoSignals | null> {
  const listed = await new Promise<string[] | null>((ok) =>
    execFile('git', ['-C', dir, 'ls-files', '-z'], { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, out) => ok(err ? null : String(out).split('\0').filter(Boolean)))
  )
  if (listed) return signalsFrom(listed, true)
  const names: string[] = []
  const until = Date.now() + timeoutMs
  const walk = async (rel: string, depth: number): Promise<void> => {
    if (depth > 6 || names.length >= WALK_MAX || Date.now() > until) return
    const entries = await readdir(join(dir, rel), { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (names.length >= WALK_MAX) return
      const p = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (!SKIP.has(e.name) && !e.name.startsWith('.')) await walk(p, depth + 1)
      } else if (e.isFile()) names.push(p)
    }
  }
  await walk('', 0)
  return signalsFrom(names, false)
}
