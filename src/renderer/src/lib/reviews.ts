// A session's reviews in the renderer: loaded from main once, changed here and written back through main,
// which keeps them in LARP's state folder. Changes and the chat's R chips read the same list.
import { useCallback, useSyncExternalStore } from 'react'
import { type HeldReview, newReviewId, openCount, type RangePick, type Review, type ReviewComment, type ReviewRange, type SendResult } from '../../../../shared/review.mts'
import { setSide } from './sidepanel'

const NONE: Review[] = []
const NO_HELD: HeldReview[] = []
const cache = new Map<string, Review[]>()
/** The Send reviews main still holds per session (a prompt waits there), loaded when first asked for. */
const held = new Map<string, HeldReview[]>()
const loading = new Set<string>()
const subs = new Map<string, Set<() => void>>()

const ping = (session: string): void => {
  for (const f of subs.get(session) ?? []) f()
}

function load(session: string): void {
  if (loading.has(session) || !window.reviews) return
  loading.add(session)
  window.reviews.list(session).then(
    (list) => {
      loading.delete(session)
      cache.set(session, list)
      ping(session)
    },
    () => loading.delete(session)
  )
}

let listening = false
function listen(): void {
  if (listening || !window.reviews) return
  listening = true
  // Main says when a session's reviews changed on disk; a list this window wrote comes back the same.
  window.reviews.onChange((session) => {
    if (cache.has(session)) load(session)
    if (held.has(session)) loadHeld(session)
  })
}

function loadHeld(session: string): void {
  window.reviews.held(session).then(
    (list) => {
      held.set(session, list.length ? list : NO_HELD)
      ping(session)
    },
    () => {}
  )
}

function heldOf(session: string): HeldReview[] {
  listen()
  if (!held.has(session)) {
    held.set(session, NO_HELD)
    loadHeld(session)
  }
  return held.get(session)!
}

/** The session's Send reviews that wait for a prompt there to be answered. */
export function useHeld(session: string): HeldReview[] {
  const subscribe = useCallback(
    (f: () => void) => {
      if (!subs.has(session)) subs.set(session, new Set())
      subs.get(session)!.add(f)
      return () => subs.get(session)?.delete(f)
    },
    [session]
  )
  return useSyncExternalStore(subscribe, () => heldOf(session))
}

/**
 * Send review: comments `ns` of the review go into the session as one message, with my note after them. The
 * note leaves the panel now (it travels with the message); main types the message at once, or holds it while a
 * prompt waits in the session.
 */
export async function sendReview(r: Review, ns: number[], opts: Pick<HeldReview, 'followUp' | 'now' | 'note'>): Promise<SendResult> {
  // Only a send that carries the note takes it out of the panel (a review of one from the editor does not).
  if (opts.note?.trim() && r.note) saveReview({ ...r, note: '' })
  await writes.get(r.session)
  try {
    const out = await window.reviews.send({ session: r.session, review: r.id, ns, followUp: opts.followUp, ...(opts.now ? { now: opts.now } : {}), ...(opts.note?.trim() ? { note: opts.note } : {}) })
    loadHeld(r.session)
    return out
  } catch (e) {
    // Nothing went out: the note comes back.
    if (opts.note?.trim()) saveReview({ ...(reviewsOf(r.session).find((x) => x.id === r.id) ?? r), note: opts.note })
    throw e
  }
}

/** Take back a Send review that still waits; its note goes back into the panel. */
export async function cancelSend(session: string, id: string): Promise<void> {
  const h = await window.reviews.cancel(session, id)
  const r = reviewsOf(session).find((x) => x.id === id)
  if (h?.note && r && !r.note?.trim()) saveReview({ ...r, note: h.note })
  loadHeld(session)
}

export function reviewsOf(session: string): Review[] {
  listen()
  if (!cache.has(session)) {
    load(session)
    return NONE
  }
  return cache.get(session)!
}

/** The session's reviews, newest first. Empty until main answered. */
export function useReviews(session: string | null): Review[] {
  const subscribe = useCallback(
    (f: () => void) => {
      if (!session) return () => {}
      if (!subs.has(session)) subs.set(session, new Set())
      subs.get(session)!.add(f)
      return () => subs.get(session)?.delete(f)
    },
    [session]
  )
  return useSyncExternalStore(subscribe, () => (session ? reviewsOf(session) : NONE))
}

/** The last write of each session's reviews to main: a send waits for it, so main reads what the panel shows. */
const writes = new Map<string, Promise<unknown>>()

/** Store a review: here at once, in main's file right after. */
export function saveReview(r: Review): void {
  const next = { ...r, updated: Date.now() }
  cache.set(r.session, [next, ...reviewsOf(r.session).filter((x) => x.id !== r.id)])
  ping(r.session)
  const w = (writes.get(r.session) ?? Promise.resolve()).then(() => window.reviews.put(next)).catch(() => load(r.session))
  writes.set(r.session, w)
}

export function deleteReview(session: string, id: string): void {
  cache.set(
    session,
    reviewsOf(session).filter((x) => x.id !== id)
  )
  ping(session)
  void window.reviews.remove(session, id)
}

/** A new, empty review of a range. */
export function makeReview(session: string, fields: Pick<Review, 'vcs' | 'root' | 'range' | 'head'>): Review {
  const now = Date.now()
  return { v: 1, id: newReviewId(reviewsOf(session).map((r) => r.id)), session, ...fields, created: now, updated: now, next: 1, comments: [], viewed: {} }
}

/** The review with a comment added; it gets the next R number. */
export function withComment(r: Review, c: Omit<ReviewComment, 'n' | 'created' | 'updated' | 'sent' | 'status'>): Review {
  const now = Date.now()
  return { ...r, next: r.next + 1, comments: [...r.comments, { ...c, n: r.next, status: 'open', created: now, updated: now, sent: null }] }
}

/** Open Changes on a review and scroll to one of its comments (an R chip in the chat). */
/**
 * Open a review in Changes, at comment `n` when given. `known` is what a card knows of a review this window
 * has not loaded yet (review_show's answer), so the card works before the store does.
 */
export function openReview(session: string, id: string, n?: number, known?: Pick<Review, 'id' | 'root' | 'range'>): void {
  const r = reviewsOf(session).find((x) => x.id === id) ?? known
  if (r) showReview(session, r, n)
}

/**
 * Open Changes in review mode on a review: its repository, whichever one Changes shows now, and its range;
 * with `n`, scrolled to that comment. Needs only what the review names, so a card works before this window
 * loaded the session's reviews.
 */
export function showReview(session: string, r: Pick<Review, 'id' | 'root' | 'range'>, n?: number): void {
  setSide(session, () => ({
    open: true,
    tab: 'changes',
    root: r.root || null,
    range: r.range.kind === 'worktree' ? null : r.range,
    step: null,
    reviewing: true,
    ...(n != null ? { jump: { review: r.id, n, at: Date.now() } } : {})
  }))
  dispatchEvent(new CustomEvent('larp:side-show', { detail: session }))
}

/** Open comments over the reviews of several sessions (a ticket's sessions on the board), live. */
export function useOpenCount(sessions: string[]): number {
  const key = sessions.join('\n')
  const subscribe = useCallback(
    (f: () => void) => {
      const ids = key ? key.split('\n') : []
      for (const s of ids) {
        if (!subs.has(s)) subs.set(s, new Set())
        subs.get(s)!.add(f)
      }
      return () => {
        for (const s of ids) subs.get(s)?.delete(f)
      }
    },
    [key]
  )
  return useSyncExternalStore(subscribe, () => (key ? openCount(key.split('\n').flatMap((s) => reviewsOf(s))) : 0))
}

/**
 * Open a session's Changes tab on a repository and a range. `root`: a repository folder (absolute; null or
 * left out: the session's own folder). `range`: a range Changes handed out, or a pick to resolve first
 * (`{ kind: 'text', text: 'A..B' }`); left out, the working copy view. Resolves to an error message when the
 * pick names nothing, else null.
 */
export async function openChanges(session: string, opts: { root?: string | null; range?: ReviewRange | RangePick | null; reviewing?: boolean } = {}): Promise<string | null> {
  const root = opts.root ?? null
  let range: ReviewRange | null = null
  const want = opts.range ?? null
  if (want && 'label' in want) range = want.kind === 'worktree' ? null : want
  else if (want && want.kind !== 'worktree') {
    const got = await window.files.resolve(session, want, root).catch((e: Error) => ({ error: e.message }))
    if ('error' in got) return got.error
    range = got.range
  }
  setSide(session, (s) => ({ open: true, tab: 'changes', root, range, step: null, reviewing: opts.reviewing ?? s.reviewing }))
  dispatchEvent(new CustomEvent('larp:side-show', { detail: session }))
  return null
}
