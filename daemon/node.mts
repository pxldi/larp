// Persistent node identity for this daemon instance (~/.local/state/larp/node.json).
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import type { NodeCapabilities, NodeIdentity } from '../shared/remote.mts'
import { STATE } from './state.mts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const NODE_FILE = join(STATE, 'node.json')

interface NodeStoreFile {
  id: string
  createdAt: string
}

export async function loadNodeId(file = NODE_FILE): Promise<string> {
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as Partial<NodeStoreFile>
    if (typeof raw.id === 'string' && UUID_RE.test(raw.id)) return raw.id
  } catch {
    /* first run or corrupt file: generate a fresh node id */
  }
  const next: NodeStoreFile = { id: randomUUID(), createdAt: new Date().toISOString() }
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(next, null, 2))
  if (process.platform !== 'win32') await chmod(file, 0o600).catch(() => {})
  return next.id
}

export const DEFAULT_CAPABILITIES: NodeCapabilities = {
  files: true,
  vcs: true,
  media: true,
  reviews: true,
  resources: true,
  respond: true
}

export function buildNodeIdentity(opts: {
  id: string
  customName: string | null
  tailscaleHost?: string | null
  tailscaleDns?: string | null
  tailscaleUser?: string | null
  version: string
  startedAt: string
  capabilities?: Partial<NodeCapabilities>
}): NodeIdentity {
  const host = hostname()
  const name = opts.customName?.trim() || opts.tailscaleHost?.trim() || host
  return {
    id: opts.id,
    name,
    platform: process.platform,
    hostname: host,
    tailscaleDns: opts.tailscaleDns ?? null,
    tailscaleUser: opts.tailscaleUser ?? null,
    version: opts.version,
    startedAt: opts.startedAt,
    capabilities: { ...DEFAULT_CAPABILITIES, ...opts.capabilities }
  }
}
