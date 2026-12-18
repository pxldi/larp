// The review queue in the app (shared/review-queue.mts): the daemon's cards and latest decisions, kept outside React
// so the review tab, the sidebar row and the palette share one copy. It follows the daemon's `review-queue` event;
// nothing polls. The three decisions go through here, each with a toast and an Undo where there is one.
import { createContext, useContext, useMemo, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { ACTIONS, type ReviewAction, type ReviewDecision, type ReviewItem, undoable } from '../../../../shared/review-queue.mts'

type Q = { items: ReviewItem[]; decisions: ReviewDecision[]; held: string[] }
let q: Q = { items: [], decisions: [], held: [] }
const subs = new Set<() => void>()
const set = (next: Partial<Q>): void => {
  q = { ...q, ...next }
  for (const f of subs) f()
}

let following = false
/** Load once and follow the daemon's changes (one window, one listener). */
export function followReviewQueue(): void {
  if (following) return
  following = true
  const load = (): void => void window.reviewQueue.list().then((r) => set({ items: r.items, decisions: r.decisions, held: r.held }), () => {})
  load()
  window.reviewQueue.onChange((e) => set({ items: e.items, decisions: [...e.decisions].reverse() }))
  // Back in touch with the daemon: what changed meanwhile.
  window.larp.onDaemon((up) => up && load())
}

export const ReviewScope = createContext<Readonly<Record<string, unknown>> | null>(null)

export function useReviewQueue(): Q {
  const members = useContext(ReviewScope)
  const queue = useSyncExternalStore(
    (cb) => (subs.add(cb), () => void subs.delete(cb)),
    () => q
  )
  return useMemo(() => members ? {
    items: queue.items.filter((item) => Object.hasOwn(members, item.session)),
    decisions: queue.decisions.filter((item) => Object.hasOwn(members, item.session)),
    held: queue.held.filter((id) => Object.hasOwn(members, id))
  } : queue, [members, queue])
}

export const useReviewCount = (): number => useReviewQueue().items.length

const clean = (e: Error): string => e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '')

/** Take a decision back; the toast says what came back and what could not. */
export function undoDecision(d: ReviewDecision): void {
  void window.reviewQueue.undo(d.id).then(
    (r) => (r.ticketBack ? toast.warning(`${d.key ?? d.name} is back in the queue`, { description: r.ticketBack }) : toast(`${d.key ?? d.name} is back in the queue`, { duration: 3000 })),
    (e: Error) => toast.error('Not undone', { description: clean(e) })
  )
}

/** One decision on a card, with a toast that says what happened and offers Undo. */
export async function decide(session: string, label: string, action: ReviewAction, text?: string): Promise<ReviewDecision | null> {
  try {
    const d = await window.reviewQueue.act(session, action, text)
    const bits = [
      d.ticket ? `${d.ticket.key} → ${d.ticket.to.name}` : d.ticketNote,
      d.archived ? 'archived' : null,
      action === 'again' ? (d.held ? 'goes in once its prompt is answered' : 'sent') : null
    ].filter(Boolean)
    toast(`${label} ${ACTIONS[action].done}`, {
      description: bits.join(' · ') || undefined,
      duration: 8000,
      action: undoable(d) ? { label: 'Undo', onClick: () => undoDecision(d) } : undefined
    })
    return d
  } catch (e) {
    toast.error(`${label}: not ${ACTIONS[action].done}`, { description: clean(e as Error) })
    return null
  }
}

/** Open the queue from anywhere (the palette, the sidebar row): the review tab shows it and takes the keyboard. */
export const REVIEW_FOCUS = 'larp:review-focus'
let focusWanted = false
export function wantReviewFocus(): void {
  focusWanted = true
  window.dispatchEvent(new Event(REVIEW_FOCUS))
}
/** Whether a focus was asked for since the last look; it is taken once. */
export function takeReviewFocus(): boolean {
  const w = focusWanted
  focusWanted = false
  return w
}
