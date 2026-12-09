// The dot patterns as pure maths: how bright each dot of an n×n grid is at a time t (seconds).
// The engine in engine.ts only blends between these, so every pattern can be tested without a DOM.

/** What a loader shows. The working kinds match `kindOf` in Activity.tsx; `spin` is the small row loader. */
export type DotKind = 'think' | 'command' | 'read' | 'edit' | 'web' | 'agent' | 'tool' | 'spin' | 'idle' | 'done' | 'off'

export const WORKING: readonly DotKind[] = ['think', 'command', 'read', 'edit', 'web', 'agent', 'tool', 'spin']

/** Unlit dots of a working pattern keep this much light, so a morph between two of them never goes dark. */
export const FLOOR = 0.14

/** Morph timing in ms: each dot eases for DURATION, and the last dot starts STAGGER after the first. */
export const DURATION = 320
export const STAGGER = 170

/** The colour of a kind, as a CSS colour; the tokens live in styles.css. */
export const COLOUR: Record<DotKind, string> = {
  think: 'var(--accent)',
  command: 'var(--amber)',
  read: 'var(--blue)',
  edit: 'var(--accent)',
  web: 'var(--blue)',
  agent: 'var(--amber)',
  tool: 'var(--accent)',
  spin: 'var(--accent)',
  idle: 'var(--muted)',
  done: 'var(--muted)',
  off: 'var(--muted)'
}

/** After this many seconds a kind stops changing, so the engine can stop drawing it. */
export const STILL_AFTER: Record<DotKind, number> = {
  think: Infinity,
  command: Infinity,
  read: Infinity,
  edit: Infinity,
  web: Infinity,
  agent: Infinity,
  tool: Infinity,
  spin: Infinity,
  idle: 0,
  done: 1.6,
  off: 0
}

/** The time at which a kind's frame stands for it best; used as its still picture with reduced motion. */
export const POSE: Record<DotKind, number> = {
  think: 0.55,
  command: 0.9,
  read: 0.3,
  edit: 1.0,
  web: 0.35,
  agent: 0.2,
  tool: 0.4,
  spin: 0.3,
  idle: 0,
  done: 2,
  off: 0
}

const TAU = Math.PI * 2
const clamp = (x: number, lo = 0, hi = 1): number => (x < lo ? lo : x > hi ? hi : x)
const frac = (x: number): number => x - Math.floor(x)
const mod = (x: number, m: number): number => ((x % m) + m) % m
/** A stable pseudo-random number in [0,1) for an integer. */
export const hash = (k: number): number => frac(Math.sin(k * 127.1 + 311.7) * 43758.5453)
const smooth = (x: number): number => {
  const c = clamp(x)
  return c * c * (3 - 2 * c)
}
/** Lift a 0..1 brightness so it never drops below the floor. */
const lift = (v: number): number => FLOOR + (1 - FLOOR) * clamp(v)

/** Grid position of dot i: column, row, and both scaled to [-1, 1] with the centre at 0. */
export function cell(i: number, n: number): { c: number; r: number; x: number; y: number } {
  const c = i % n
  const r = Math.floor(i / n)
  const h = (n - 1) / 2
  return { c, r, x: h ? (c - h) / h : 0, y: h ? (r - h) / h : 0 }
}

/** Ring order of the outer cells of a 3×3 grid, clockwise from the top left. */
const RING3 = [0, 1, 2, 5, 8, 7, 6, 3]

/** A tick mark: 5×5 cells, then 3×3 cells. */
const TICK: Record<number, Set<number>> = {
  5: new Set([10, 16, 12, 8, 4]),
  3: new Set([3, 7, 2])
}

/** Brightness of dot i (0..1) for a kind at time t seconds since that kind began. */
export function brightness(kind: DotKind, i: number, n: number, t: number): number {
  const { c, r, x, y } = cell(i, n)
  const dist = Math.hypot(x, y) / Math.SQRT2 // 0 at the centre, 1 in a corner
  switch (kind) {
    case 'off':
      return 0
    case 'idle':
      return i === (n * n - 1) / 2 ? 0.45 : FLOOR
    case 'done': {
      // The tick lights fully, then dims to a quiet level.
      const on = TICK[n]?.has(i) ?? i === (n * n - 1) / 2
      const quiet = 0.5 + 0.5 * Math.exp(-Math.max(0, t - 0.25) / 0.28)
      return on ? quiet : 0.1
    }
    case 'think': {
      // A slow shimmer: each dot swells on its own beat, only a few bright at once, the middle a little warmer.
      const beat = 0.5 + 0.5 * Math.sin(TAU * (t / 2.4 + hash(i)))
      return lift(beat ** 4 * (1 - 0.3 * dist))
    }
    case 'command': {
      // Lines of output: rows of uneven length scroll up one at a time, the newest at the bottom.
      const step = 0.34
      const pos = t / step
      const k = Math.floor(pos)
      const ease = smooth((pos - k) / 0.45)
      const lineAt = (row: number): number => {
        const line = k + row
        const len = 1 + Math.floor(hash(line + 17) * n)
        return c < len ? 1 : 0
      }
      // Blend the frame before and after the scroll for a smooth move by one row.
      const v = lineAt(r) * (1 - ease) + lineAt(r + 1) * ease
      const age = 0.35 + 0.65 * (r / Math.max(1, n - 1))
      return lift(v * age)
    }
    case 'read': {
      // A sweep goes round the centre and leaves a fading trail behind it.
      if (dist < 0.01) return 0.55
      const sweep = (TAU * t) / 1.5
      const d = mod(sweep - Math.atan2(y, x) + Math.PI, TAU) - Math.PI // < 0: the sweep has yet to come
      return lift(d < 0 ? Math.exp(-((d / 0.3) ** 2)) : Math.exp(-d * 1.4))
    }
    case 'edit': {
      // A cursor writes the grid in reading order, dot by dot, then the page clears.
      const per = 0.065
      const cells = n * n
      const write = cells * per
      const cycle = write + 0.45 + 0.3
      const u = mod(t, cycle)
      const written = u / per
      // The dot under the cursor swells to full, then calms to the written level as the cursor moves on.
      const at = Math.floor(written)
      if (u < write) {
        if (i < at - 1) return lift(0.7)
        if (i === at - 1) return lift(1 - 0.3 * smooth(frac(written)))
        if (i === at) return lift(smooth(frac(written)))
        return FLOOR
      }
      if (u < write + per) return lift(i === cells - 1 ? 1 - 0.3 * smooth((u - write) / per) : 0.7)
      const clear = smooth((u - write - 0.45) / 0.3)
      return lift(0.7 * (1 - clear))
    }
    case 'web': {
      // Rings travel out from the centre, two at a time.
      let v = 0
      for (const off of [0, 0.5]) {
        const p = frac(t / 1.3 + off)
        const ring = p * 1.25
        v = Math.max(v, Math.exp(-(((dist - ring) / 0.17) ** 2)) * smooth(p / 0.15) * (1 - p * 0.8))
      }
      return lift(v)
    }
    case 'agent': {
      // Three lights circle the centre, a third of a turn apart.
      let v = 0
      for (let k = 0; k < 3; k++) {
        const a = (TAU * t) / 2.2 + (k * TAU) / 3
        const d2 = (x - 0.72 * Math.cos(a)) ** 2 + (y - 0.72 * Math.sin(a)) ** 2
        v = Math.max(v, Math.exp(-d2 / 0.14))
      }
      return lift(v)
    }
    case 'tool': {
      // Columns rise and fall like a level meter.
      const level = 0.5 + 0.5 * Math.sin(TAU * (t / 0.95) + c * 1.7 + hash(c) * 2)
      const fromBottom = n - 1 - r
      return lift(clamp(level * n - fromBottom))
    }
    case 'spin': {
      // A light runs round the edge with a short tail; the middle stays dim.
      if (n !== 3) return brightness('agent', i, n, t)
      const at = RING3.indexOf(i)
      if (at < 0) return FLOOR
      const head = t / 0.095
      const behind = mod(head - at, 8)
      return lift(behind > 7 ? smooth(behind - 7) : Math.exp(-behind * 0.75))
    }
  }
}

/** When dot i starts to ease in a morph, in ms: the centre first, then outwards, with a little jitter. */
export function delayOf(i: number, n: number): number {
  const { x, y } = cell(i, n)
  const dist = Math.hypot(x, y) / Math.SQRT2
  return Math.round(dist * (STAGGER - 30) + hash(i + 91) * 30)
}

/** The morph curve: a cubic ease in and out. */
export function ease(p: number): number {
  const x = clamp(p)
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2
}

/** How far dot i is through a morph that began `ms` ago (0..1, eased). */
export function progress(i: number, n: number, ms: number): number {
  return ease((ms - delayOf(i, n)) / DURATION)
}

/** Total length of a morph in ms. */
export const MORPH_MS = STAGGER + DURATION
