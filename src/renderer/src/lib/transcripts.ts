// Transcripts per session, kept outside React; panes subscribe while visible.
import { useCallback, useRef, useSyncExternalStore } from 'react'
import type { TranscriptItem } from '../../../../shared/protocol'
import { useShown } from './shown'

const items = new Map<string, TranscriptItem[]>()
const subs = new Map<string, Set<() => void>>()
const refs = new Map<string, number>()
/** Sessions whose history has come in since they were followed. */
const loaded = new Set<string>()
// Older pages are kept apart so the composer's pending-message offsets stay valid.
const history = new Map<string, { before: number | null; older: TranscriptItem[]; all: TranscriptItem[] }>()
const requesting = new Set<string>()
const EMPTY: TranscriptItem[] = []
let listening = false
/**
 * Sessions no view shows any more, most recently left last. They stay followed, with their items, so a view
 * that mounts again (a tab its pane let go, a pane maximized) has the whole chat at once
 * instead of reloading it from the daemon (120 kB to 1.1 MB) behind "Nothing yet". The oldest one past WARM lets go.
 */
const warm = new Set<string>()
const WARM = 16

function drop(id: string): void {
  void window.larp.unfollow(id)
  items.delete(id)
  loaded.delete(id)
  history.delete(id)
  requesting.delete(id)
}

function listen(): void {
  if (listening) return
  listening = true
  window.larp.onTranscript((id, message) => {
    // A batch still on its way when the last pane let go would start the next load with half a transcript.
    if (!refs.get(id) && !warm.has(id)) return
    if (!Array.isArray(message)) {
      requesting.delete(id)
      const older = message.older ? [...message.items, ...(history.get(id)?.older ?? [])] : []
      if (!message.older) items.set(id, message.items)
      history.set(id, { before: message.before, older, all: [...older, ...(items.get(id) ?? [])] })
      loaded.add(id)
      for (const f of subs.get(id) ?? []) f()
      return
    }
    const batch = message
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
    const latest = [...next, ...fresh]
    items.set(id, latest)
    const page = history.get(id)
    if (page) history.set(id, { ...page, all: [...page.older, ...latest] })
    for (const f of subs.get(id) ?? []) f()
  })
}

function subscribe(id: string, f: () => void): () => void {
  listen()
  if (!subs.has(id)) subs.set(id, new Set())
  subs.get(id)!.add(f)
  const n = (refs.get(id) ?? 0) + 1
  refs.set(id, n)
  // Still followed from the last time: its items are current, and a second follow would send the history again.
  if (n === 1 && !warm.delete(id)) {
    items.delete(id)
    loaded.delete(id)
    void window.larp.follow(id)
  }
  return () => {
    subs.get(id)?.delete(f)
    const left = (refs.get(id) ?? 1) - 1
    refs.set(id, left)
    if (left === 0) {
      warm.add(id)
      for (const old of warm) {
        if (warm.size <= WARM) break
        warm.delete(old)
        drop(old)
      }
    }
  }
}

/** A session that is gone: nothing will show it again. */
export function forgetTranscript(id: string): void {
  if (warm.delete(id)) drop(id)
}

/**
 * A value of the store that holds still while its tab is hidden: the subscription (and with it the follow) stays,
 * so the transcript is there when the tab shows again, but new batches do not render a chat nobody sees.
 */
function useHeld<T>(id: string, read: () => T): T {
  const shown = useShown()
  const last = useRef<{ id: string; v: T } | null>(null)
  const sub = useCallback((f: () => void) => subscribe(id, f), [id])
  const get = (): T => {
    if (!shown && last.current?.id === id) return last.current.v
    const v = read()
    last.current = { id, v }
    return v
  }
  return useSyncExternalStore(sub, get)
}

export function useTranscript(id: string): TranscriptItem[] {
  return useHeld(id, () => items.get(id) ?? EMPTY)
}

export function useChatTranscript(id: string): TranscriptItem[] {
  return useHeld(id, () => history.get(id)?.all ?? items.get(id) ?? EMPTY)
}

export function useTranscriptBefore(id: string): number | null {
  return useHeld(id, () => history.get(id)?.before ?? null)
}

export function loadOlderTranscript(id: string, before: number): void {
  if (requesting.has(id) || history.get(id)?.before !== before) return
  requesting.add(id)
  void window.larp.olderTranscript(id, before).then((requested) => {
    if (!requested) requesting.delete(id)
  }, () => requesting.delete(id))
}

/** Whether the session's history has come in. Until then its chat shows only what comes from elsewhere (the task list). */
export function useTranscriptLoaded(id: string): boolean {
  return useHeld(id, () => loaded.has(id))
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
