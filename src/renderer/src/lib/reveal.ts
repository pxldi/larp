// "Show me this message": the palette's search asks, the chat view of that session scrolls there.
let target: { session: string; item: string; n: number } | null = null
const subs = new Set<() => void>()
let n = 0

export function reveal(session: string, item: string): void {
  target = { session, item, n: ++n }
  for (const s of subs) s()
}

export function revealTarget(): typeof target {
  return target
}

export function onReveal(cb: () => void): () => void {
  subs.add(cb)
  return () => subs.delete(cb)
}
