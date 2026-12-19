// Multi-node client types and saved remote node store helpers (zero Electron imports).
import type { NodeIdentity } from './remote.mts'

export const LOCAL_NODE_ID = 'local'

export type NodeConnectionStatus = 'online' | 'connecting' | 'offline' | 'auth_error'

export interface SavedRemoteNode {
  id: string
  name: string
  url: string
  addedAt: string
  /** Plaintext token (CLI/headless mode) or omitted when stored encrypted via OS keyring. */
  token?: string
  /** Base64-encoded encrypted token when Electron safeStorage is available. */
  tokenEnc?: string
}

export interface NodeState {
  id: string
  name: string
  local: boolean
  url: string | null
  status: NodeConnectionStatus
  error: string | null
  identity: NodeIdentity | null
  lastSeenAt: string | null
}

/** Merge projects across nodes by case-insensitive name while keeping standalone per-node IDs intact. */
export interface UnifiedProjectGroup<P extends { id: string; name: string }> {
  key: string
  name: string
  primary: P
  members: { nodeId: string; project: P }[]
}

export function unifyProjectsByName<P extends { id: string; name: string; order: number }>(
  byNode: { nodeId: string; projects: P[] }[]
): UnifiedProjectGroup<P>[] {
  const map = new Map<string, UnifiedProjectGroup<P>>()
  for (const { nodeId, projects } of byNode) {
    const sorted = [...projects].sort((a, b) => a.order - b.order)
    for (const project of sorted) {
      const key = project.name.trim().toLowerCase()
      const existing = map.get(key)
      if (existing) {
        existing.members.push({ nodeId, project })
      } else {
        map.set(key, { key, name: project.name, primary: project, members: [{ nodeId, project }] })
      }
    }
  }
  return [...map.values()]
}
