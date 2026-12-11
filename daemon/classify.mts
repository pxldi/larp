// The model choice's classifier call (shared/model-choice.mts): one `claude -p` on a small model with the same flags
// as the title call, on an account's config dir, in an empty folder of LARP's own. It reads the brief, a few facts
// from the folder's file names (never their contents) and the user's own history lines. It knows nothing of
// sessions, so the check before a start (shared/clarify.mts) calls it too. Any failure gives null.
import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { oneShotArgs } from '../shared/auto-title.mts'
import { CLASSIFY_MODEL, CLASSIFY_SYSTEM, CLASSIFY_TIMEOUT_MS, classifyInput, type Classified, parseClassified, type RepoSignals, signalsFrom } from '../shared/model-choice.mts'
import { oneShot } from './auto-title.mts'
import { INDEX_MAX } from '../shared/clarify.mts'

export interface ClassifyCall {
  claude: string
  /** CLAUDE_CONFIG_DIR, or null for ~/.claude. */
  configDir: string | null
  brief: string
  signals: RepoSignals | null
  history: string[]
  /** Research notes in the folder (paths), so the call can name the ones to read first. */
  notes?: string[]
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
    input: classifyInput({ brief: c.brief, signals: c.signals, history: c.history, notes: c.notes }),
    timeoutMs: c.timeoutMs ?? CLASSIFY_TIMEOUT_MS
  })
  return { result: out ? parseClassified(out.text, c.notes ?? []) : null, usd: out?.usd ?? null, model: out?.model ?? null }
}

const SKIP = new Set(['node_modules', '.git', '.hg', 'dist', 'build', 'out', 'target', '.venv', 'venv', '__pycache__', '.next', '.cache', 'vendor', '.godot', 'Library', 'obj', 'bin'])
const WALK_MAX = 20_000

/** File names in a folder: git's list when it is a repository, else a bounded walk that skips build and package folders. */
export async function repoSignals(dir: string, timeoutMs = 3000): Promise<RepoSignals | null> {
  const { names, git } = await fileNames(dir, timeoutMs)
  return signalsFrom(names, git)
}

const NOTE_RE = /\.(md|mdx|txt|org|rst|adoc)$/i
const NOTE_DIR_RE = /(^|\/)(research|recherche)\//i
const INDEX_HEAD_RE = /^#{1,4}\s.*\b(research|recherche)\b/i

/**
 * A folder's research notes, as paths: the text files under a `research/` or `recherche/` folder (e.g.
 * docs/research/), and the files linked from a "Research" or "Recherche" section of spec/README.md or README.md.
 * Only the paths go to the classifier, never what the files say.
 */
export async function researchIndex(dir: string, timeoutMs = 3000): Promise<string[]> {
  const { names } = await fileNames(dir, timeoutMs)
  const found = names.filter((n) => NOTE_DIR_RE.test(n) && NOTE_RE.test(n))
  const have = new Set(names)
  for (const readme of ['spec/README.md', 'README.md']) {
    if (!have.has(readme)) continue
    const text = await readFile(join(dir, readme), 'utf8').catch(() => '')
    const base = readme.includes('/') ? readme.slice(0, readme.lastIndexOf('/') + 1) : ''
    for (const p of sectionLinks(text)) {
      const rel = normal(p.startsWith('/') ? p.slice(1) : `${base}${p}`)
      if (rel && have.has(rel) && !found.includes(rel)) found.push(rel)
    }
  }
  return found.slice(0, INDEX_MAX)
}

/** Link targets and backticked paths in a README's research section, up to the next heading of its level or higher. */
export function sectionLinks(text: string): string[] {
  const lines = text.split('\n')
  const out: string[] = []
  let level = 0
  for (const line of lines) {
    const h = /^(#{1,6})\s/.exec(line)
    if (h) {
      if (level && h[1].length <= level) level = 0
      if (!level && INDEX_HEAD_RE.test(line)) level = h[1].length
      continue
    }
    if (!level) continue
    for (const m of line.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)|`([^`\s]+\.[a-z]{2,5})`/gi)) out.push(unescapeLink(m[1] ?? m[2]))
  }
  return out.filter((p) => !/^[a-z]+:/i.test(p))
}

const unescapeLink = (p: string): string => {
  try {
    return decodeURI(p)
  } catch {
    return p
  }
}

/** a/./b/../c → a/c; null when it leaves the folder. */
function normal(p: string): string | null {
  const out: string[] = []
  for (const part of p.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!out.length) return null
      out.pop()
    } else out.push(part)
  }
  return out.join('/') || null
}

async function fileNames(dir: string, timeoutMs: number): Promise<{ names: string[]; git: boolean }> {
  const listed = await new Promise<string[] | null>((ok) =>
    execFile('git', ['-C', dir, 'ls-files', '-z'], { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, out) => ok(err ? null : String(out).split('\0').filter(Boolean)))
  )
  if (listed) return { names: listed, git: true }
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
  return { names, git: false }
}
