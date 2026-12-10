import { useRef } from 'react'

type Obj = Record<string, unknown>
type Fn = (...args: unknown[]) => unknown

/**
 * `next` as an object that stays the same while its data does. Its functions are stand-ins that call the
 * function of the latest `next`, so a new function alone (an arrow made again on each render) changes nothing.
 * Any other field that changes (by identity), or a field that comes or goes, makes a new object. `fns` holds the
 * stand-ins and the latest functions across calls.
 */
export function stableObject<T extends object>(prev: T | null, next: T, fns: Map<string, { latest: Fn; call: Fn }>): T {
  const p = prev as Obj | null
  let same = !!p && Object.keys(p).length === Object.keys(next).length
  const out: Obj = {}
  for (const [k, v] of Object.entries(next)) {
    if (typeof v === 'function') {
      let f = fns.get(k)
      if (!f) {
        const slot: { latest: Fn; call: Fn } = { latest: v as Fn, call: (...a) => slot.latest(...a) }
        f = slot
        fns.set(k, f)
      }
      f.latest = v as Fn
      out[k] = f.call
    } else out[k] = v
    if (same && (!p || !(k in p) || p[k] !== out[k])) same = false
  }
  return same && prev ? prev : (out as T)
}

/**
 * The same object across renders while its data stays the same (see stableObject). For a context value made
 * from state and callbacks on every render: its consumers then render when the data changes, not each time the
 * provider does.
 */
export function useStable<T extends object>(next: T): T {
  const prev = useRef<T | null>(null)
  const fns = useRef(new Map<string, { latest: Fn; call: Fn }>())
  prev.current = stableObject(prev.current, next, fns.current)
  return prev.current
}

/**
 * An object whose fields always read `v` as of the last render: the same object for the component's life, so
 * a memo below it does not render for a new `v` alone. Data read from it during a render is current for that
 * render; whoever passes it down also passes what says when that data changed.
 */
export function useLatest<T extends object>(v: T): T {
  const ref = useRef(v)
  ref.current = v
  const out = useRef<T | null>(null)
  if (!out.current) {
    const o = {} as T
    for (const k of Object.keys(v))
      Object.defineProperty(o, k, { enumerable: true, get: () => (ref.current as Record<string, unknown>)[k] })
    out.current = o
  }
  return out.current
}

/** `base` with `extra` over it. The other fields read `base` each time they are used, so they follow it. */
export function overlay<T extends object>(base: T, extra: Partial<T>): T {
  const o = { ...extra } as Record<string, unknown>
  for (const k of Object.keys(base))
    if (!(k in extra))
      Object.defineProperty(o, k, { enumerable: true, get: () => (base as Record<string, unknown>)[k] })
  return o as T
}
