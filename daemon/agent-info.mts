// Which CLIs a new session can run, for the app's New Session dialog: whether agy is installed, and its models.
// Also agy's quota for the sidebar meter (`agy usage`), as agy has no endpoint LARP could ask with a token.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { type AccountUsage, mapAgyUsage } from '../shared/accounts.mts'
import { AGENT_NAMES } from '../shared/agent-kind.mts'
import type { AgentInfo } from '../shared/protocol.ts'
import { OMP_EFFORT_RE } from '../shared/model-choice.mts'
import { ompExecutable } from '../shared/omp-executable.mts'
import { agyPath } from './agy-cli.mts'
import { fetchCodexModels } from './codex-app-server.mts'
import { codexProfileEnv } from './codex-profiles.mts'
import type { CodexProfile } from '../shared/codex-profiles.mts'

/** `agy models` prints "slug<TAB>name" per line, after a "Fetching…" line. */
export function parseModels(out: string): { id: string; name: string }[] {
  return out
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((p) => p.length >= 2 && /^[\w.-]+$/.test(p[0].trim()))
    .map((p) => ({ id: p[0].trim(), name: p[1].trim() }))
}

let models: { id: string; name: string }[] | null = null

async function agyModels(bin: string): Promise<{ id: string; name: string }[]> {
  if (models) return models
  const out = await new Promise<string>((ok) =>
    execFile(bin, ['models'], { timeout: 20_000 }, (err, stdout) => ok(err ? '' : String(stdout)))
  )
  const list = parseModels(out)
  // Asked once per daemon run; a failed answer is asked again next time.
  if (list.length) models = list
  return list
}

const codexCache = new Map<string | null, { at: number; models: Promise<AgentInfo['models']> }>()

export function codexModels(profile?: CodexProfile): Promise<AgentInfo['models']> {
  const home = profile?.home ?? null
  const cached = codexCache.get(home)
  if (cached && Date.now() - cached.at < 60_000) return cached.models
  const models = fetchCodexModels(codexProfileEnv(process.env, home)).catch(() => {
    codexCache.delete(home)
    return []
  })
  codexCache.set(home, { at: Date.now(), models })
  return models
}

export async function agentInfo(agy?: string, includeCodex = true): Promise<AgentInfo[]> {
  const bin = agyPath({ agy })
  const installed = existsSync(bin)
  const [codex, antigravity] = await Promise.all([includeCodex ? codexModels() : [], installed ? agyModels(bin) : []])
  return [
    { kind: 'claude', name: AGENT_NAMES.claude, installed: true, models: [] },
    { kind: 'codex', name: AGENT_NAMES.codex, installed: true, models: codex },
    { kind: 'agy', name: AGENT_NAMES.agy, installed, models: antigravity }
  ]
}

const ompCatalog = new Map<string, { at: number; models: Promise<AgentInfo['models']> }>()

export async function ompInfo(command?: string): Promise<AgentInfo> {
  const bin = ompExecutable(command)
  const info: AgentInfo = { kind: 'omp', name: AGENT_NAMES.omp, installed: !!bin, models: [] }
  if (!bin) return info
  const cached = ompCatalog.get(bin)
  if (cached && Date.now() - cached.at < 60_000) return { ...info, models: await cached.models }
  const models = new Promise<AgentInfo['models']>((ok) => {
    execFile(bin, ['models', '--json', '--no-extensions'], { timeout: 3000, env: { ...process.env, PI_OFFLINE: '1' } }, (error, stdout) => {
      if (error) return ok([])
      try {
        const data = JSON.parse(stdout) as { models?: { provider?: unknown; id?: unknown; name?: unknown; thinking?: unknown }[] }
        if (!Array.isArray(data.models)) return ok([])
        ok(data.models.flatMap((model) => {
          if (typeof model?.provider !== 'string' || typeof model.id !== 'string' || !model.provider || !model.id) return []
          const id = `${model.provider}/${model.id}`
          const name = typeof model.name === 'string' && model.name ? `${model.name} · ${model.provider}` : id
          const efforts = Array.isArray(model.thinking)
            ? [...new Set(model.thinking.filter((v): v is string => typeof v === 'string' && OMP_EFFORT_RE.test(v)))]
            : []
          return [{ id, name, ...(efforts.length ? { efforts } : {}) }]
        }))
      } catch {
        ok([])
      }
    })
  })
  ompCatalog.set(bin, { at: Date.now(), models })
  return { ...info, models: await models }
}

/** Ask agy at most this often; the app polls every 5 minutes and on focus. */
const USAGE_TTL = 60_000
let usage: { at: number; value: AccountUsage } | null = null

/**
 * Antigravity's quota as one meter; null when agy is not installed. agy's stderr is never passed on: its
 * output can carry the account's email, so only the parsed table lines leave this function.
 */
export async function agyUsage(agy?: string, now = Date.now()): Promise<AccountUsage | null> {
  const bin = agyPath({ agy })
  if (!existsSync(bin)) return null
  if (usage && now - usage.at < USAGE_TTL) return usage.value
  const out = await new Promise<string>((ok) =>
    execFile(bin, ['usage'], { timeout: 20_000 }, (err, stdout) => ok(err ? '' : String(stdout)))
  )
  const windows = mapAgyUsage(out)
  const value: AccountUsage = {
    account: { id: 'agy', name: AGENT_NAMES.agy, provider: 'agy' },
    windows: windows.length ? windows : (usage?.value.windows ?? []),
    problem: windows.length || usage?.value.windows.length ? null : 'Usage not available',
    hint: windows.length ? null : 'agy usage gave no numbers; is Antigravity CLI signed in?',
    updatedAt: windows.length ? new Date(now).toISOString() : (usage?.value.updatedAt ?? null)
  }
  usage = { at: now, value }
  return value
}
