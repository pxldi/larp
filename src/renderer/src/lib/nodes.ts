// Reactive store for connected Atlas ADE nodes (local + paired Tailscale Serve nodes).
import { useSyncExternalStore } from 'react'
import { LOCAL_NODE_ID, type NodeState } from '../../../../shared/nodes.mts'

let current: NodeState[] = []
let started = false
const listeners = new Set<() => void>()

function emit(): void {
  for (const l of listeners) l()
}

function ensureStarted(): void {
  if (started) return
  started = true
  void window.larp.nodes().then((list) => {
    current = list
    emit()
  }, () => {})
  window.larp.onNodes((list) => {
    current = list
    emit()
  })
}

export function setInitialNodes(list: NodeState[] | undefined): void {
  if (!Array.isArray(list)) return
  current = list
  emit()
}

export function useNodes(): NodeState[] {
  ensureStarted()
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current
  )
}

export const isRemoteSession = (nodeId: string | undefined | null): boolean => !!nodeId && nodeId !== LOCAL_NODE_ID
