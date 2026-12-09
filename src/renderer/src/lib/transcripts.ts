// Transcripts per session, kept outside React; panes subscribe while visible.
import { useCallback, useSyncExternalStore } from 'react'
import type { TranscriptItem } from '../../../../shared/protocol'

const items = new Map<string, TranscriptItem[]>()
const subs = new Map<string, Set<() => void>>()
const refs = new Map<string, number>()
/** Sessions whose history has come in since they were followed. */
const loaded = new Set<string>()
const EMPTY: TranscriptItem[] = []
let listening = false

function listen(): void {
  if (listening) return
  listening = true
  window.wusel.onTranscript((id, batch) => {
    // A batch still on its way when the last pane let go would start the next load with half a transcript.
    if (!refs.get(id)) return
    // The first batch without subagents is the whole history: the daemon reads the file to its end in one go.
    if (batch.some((b) => b.k !== 'agent')) loaded.add(id)
    // A subagent's item comes again on every change: replace it instead of piling up.
    const prev = items.get(id) ?? []
    const fresh = batch.filter((b) => b.k !== 'agent')
    let next = prev
    for (const b of batch)
      if (b.k === 'agent') {
        const i = next.findIndex((x) => x.k === 'agent' && x.id === b.id)
        next = i >= 0 ? [...next.slice(0, i), b, ...next.slice(i + 1)] : [...next, b]
      }
    items.set(id, [...next, ...fresh])
    for (const f of subs.get(id) ?? []) f()
  })
}

function subscribe(id: string, f: () => void): () => void {
  listen()
  if (!subs.has(id)) subs.set(id, new Set())
  subs.get(id)!.add(f)
  const n = (refs.get(id) ?? 0) + 1
  refs.set(id, n)
  if (n === 1) {
    items.delete(id)
    loaded.delete(id)
    void window.wusel.follow(id)
  }
  return () => {
    subs.get(id)?.delete(f)
    const left = (refs.get(id) ?? 1) - 1
    refs.set(id, left)
    if (left === 0) {
      void window.wusel.unfollow(id)
      items.delete(id)
      loaded.delete(id)
    }
  }
}

export function useTranscript(id: string): TranscriptItem[] {
  const sub = useCallback((f: () => void) => subscribe(id, f), [id])
  const get = useCallback(() => items.get(id) ?? EMPTY, [id])
  return useSyncExternalStore(sub, get)
}

/** Whether the session's history has come in. Until then its chat shows only what comes from elsewhere (the task list). */
export function useTranscriptLoaded(id: string): boolean {
  const sub = useCallback((f: () => void) => subscribe(id, f), [id])
  const get = useCallback(() => loaded.has(id), [id])
  return useSyncExternalStore(sub, get)
}

/** The session's latest Remote Control link, from what is loaded. Only a session shown in a pane has it loaded. */
export function remoteOf(id: string): string | null {
  const list = items.get(id) ?? EMPTY
  for (let i = list.length - 1; i >= 0; i--) {
    const it = list[i]
    if (it.k === 'remote') return it.url
  }
  return null
}
