import { brightness, COLOUR, MORPH_MS, POSE, progress, STILL_AFTER, type DotKind } from './patterns.mts'

/** A running pattern: its kind, and its own clock so a speed change does not make it jump. */
type Running = { kind: DotKind; since: number; base: number; speed: number }
/** What a morph starts from: the old pattern still running, or the dots frozen as they were. */
type Source = Running | Float32Array

/** With reduced motion a kind change is one crossfade of this length, the same for every dot. */
const FADE_MS = 220

let clock = (): number => performance.now()
let manual = false
const live = new Set<DotGrid>()
const all = new Set<DotGrid>()
let raf = 0

function frame(): void {
  raf = 0
  drawAll()
  if (live.size && !manual) raf = requestAnimationFrame(frame)
}

function wake(g: DotGrid): void {
  live.add(g)
  if (!raf && !manual) raf = requestAnimationFrame(frame)
}

/** Draw every grid that is still moving once; grids that have come to rest leave the loop. */
export function drawAll(): void {
  const now = clock()
  // A grid in a tab its pane keeps hidden leaves the loop; wakeIn() brings it back when the tab shows.
  for (const g of live) if (g.offscreen || g.hidden() || !g.draw(now)) live.delete(g)
}

// A grid scrolled out of view leaves the loop too and comes back when it scrolls in: a chat with several agents at
// work would otherwise draw every loader above the fold each frame. One observer serves all grids.
const byRoot = new Map<Element, DotGrid>()
const seen =
  typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => {
        for (const e of entries) {
          const g = byRoot.get(e.target)
          if (!g) continue
          g.offscreen = !e.isIntersecting
          if (e.isIntersecting) wake(g)
        }
      })
    : null

/** A hidden tab shows again: the grids in it that still move go back into the loop. */
export function wakeIn(el: Element): void {
  for (const g of all) if (g.inside(el)) wake(g)
}

/** For recordings: replace the clock and stop the frame loop, so frames are drawn only by drawAll(). */
export function driveManually(next: () => number): void {
  clock = next
  manual = true
  if (raf) cancelAnimationFrame(raf)
  raf = 0
}

const reducedQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null

/**
 * One loader: n×n dots inside `root`. All grids share one requestAnimationFrame loop, and the dots are
 * written through their style, so React never re-renders per frame. A grid at rest is not drawn at all.
 */
export class DotGrid {
  private root: HTMLElement
  private n: number
  private dots: HTMLSpanElement[] = []
  private last: Float32Array = new Float32Array(0)
  private cur: Running | null = null
  private from: Source = new Float32Array(0)
  private morphAt = 0
  private colour: string | null = null
  /** Per dot: the colour a morph starts from, the one it goes to, and how far the last frame got. */
  private hueFrom: string[] = []
  private hueTo: string[] = []
  private hueAt: Float32Array = new Float32Array(0)
  private reduced = reducedQuery?.matches ?? false
  /** Out of view, as the shared observer last said. */
  offscreen = false
  private onReduced = (e: MediaQueryListEvent): void => {
    this.reduced = e.matches
    wake(this)
  }

  constructor(root: HTMLElement, n: number) {
    this.root = root
    this.n = n
    root.style.setProperty('--dots-n', String(n))
    for (let i = 0; i < n * n; i++) {
      const d = document.createElement('span')
      d.className = 'dots-dot'
      root.appendChild(d)
      this.dots.push(d)
    }
    this.last = new Float32Array(n * n).fill(-1)
    this.hueAt = new Float32Array(n * n).fill(1)
    this.from = new Float32Array(n * n) // all dark: the first kind lights up from the centre
    reducedQuery?.addEventListener('change', this.onReduced)
    all.add(this)
    byRoot.set(root, this)
    seen?.observe(root)
  }

  hidden(): boolean {
    return !!this.root.closest('[data-tab-hidden]')
  }

  inside(el: Element): boolean {
    return el.contains(this.root)
  }

  /** Show a kind. A new kind morphs in dot by dot; the same kind again changes nothing. */
  set(kind: DotKind, opts: { colour?: string | null; quiet?: boolean } = {}): void {
    const now = clock()
    const speed = opts.quiet ? 0.6 : 1
    const colour = opts.colour ?? null
    this.root.style.opacity = opts.quiet ? '0.6' : '1'

    if (!this.cur || this.cur.kind !== kind) {
      const first = !this.cur
      this.from = !first && now - this.morphAt < this.morphMs() ? this.snapshot(now) : (this.cur ?? this.from)
      this.cur = { kind, since: now, base: 0, speed }
      this.morphAt = now
      this.paint(colour, kind, first)
    } else {
      if (this.cur.speed !== speed) this.cur = { kind, since: now, base: this.time(this.cur, now), speed }
      if (colour !== this.colour) {
        // A colour change alone runs the stagger again, with the pattern going on unchanged.
        this.from = now - this.morphAt < this.morphMs() ? this.snapshot(now) : this.cur
        this.morphAt = now
        this.paint(colour, kind, false)
      }
    }
    this.draw(now)
    wake(this)
  }

  /** Draw one frame. Returns whether the grid is still moving. */
  draw(now: number): boolean {
    if (!this.cur) return false
    const ms = now - this.morphAt
    const n = this.n
    for (let i = 0; i < n * n; i++) {
      const a = this.value(this.from, i, now)
      const b = this.value(this.cur, i, now)
      const k = this.reduced ? Math.min(1, ms / FADE_MS) : progress(i, n, ms)
      const v = a + (b - a) * k
      if (k !== this.hueAt[i]) {
        this.hueAt[i] = k
        this.dots[i].style.color = k >= 1 ? this.hueTo[i] : `color-mix(in oklab, ${this.hueTo[i]} ${(k * 100).toFixed(1)}%, ${this.hueFrom[i]})`
      }
      if (Math.abs(v - this.last[i]) < 0.003) continue
      this.last[i] = v
      const s = this.dots[i].style
      s.opacity = v.toFixed(3)
      s.transform = `scale(${(0.45 + 0.55 * v).toFixed(3)})`
    }
    const morphing = ms < this.morphMs()
    const moving = !this.reduced && this.time(this.cur, now) < STILL_AFTER[this.cur.kind]
    return morphing || moving
  }

  destroy(): void {
    live.delete(this)
    all.delete(this)
    seen?.unobserve(this.root)
    byRoot.delete(this.root)
    reducedQuery?.removeEventListener('change', this.onReduced)
    for (const d of this.dots) d.remove()
    this.dots = []
  }

  private morphMs(): number {
    return this.reduced ? FADE_MS : MORPH_MS
  }

  private time(r: Running, now: number): number {
    return r.base + ((now - r.since) / 1000) * r.speed
  }

  private value(src: Source, i: number, now: number): number {
    if (src instanceof Float32Array) return src[i]
    return brightness(src.kind, i, this.n, this.reduced ? POSE[src.kind] : this.time(src, now))
  }

  private snapshot(now: number): Float32Array {
    const out = new Float32Array(this.n * this.n)
    const ms = now - this.morphAt
    for (let i = 0; i < out.length; i++) {
      const a = this.value(this.from, i, now)
      const b = this.value(this.cur!, i, now)
      const k = this.reduced ? Math.min(1, ms / FADE_MS) : progress(i, this.n, ms)
      out[i] = a + (b - a) * k
    }
    return out
  }

  /**
   * Each dot takes on the new colour as its turn in the morph comes; draw() mixes the two with the same
   * curve as the brightness. A dot caught mid-morph starts from the mix it shows.
   */
  private paint(colour: string | null, kind: DotKind, instant: boolean): void {
    this.colour = colour
    const c = colour ?? COLOUR[kind]
    for (let i = 0; i < this.dots.length; i++) {
      const k = this.hueAt[i]
      this.hueFrom[i] = instant ? c : k >= 1 ? this.hueTo[i] : (this.dots[i].style.color || c)
      this.hueTo[i] = c
      this.hueAt[i] = -1
    }
  }
}
