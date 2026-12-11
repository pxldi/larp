// A lead's walk to a helper's desk and back, as Web Animations on its blob: get up, hop over, talk a moment,
// hop back, sit down. Walks of one lead queue up. With reduced motion nobody walks: the helper's desk shows the
// visit for a moment instead.

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** How long a lead stays at a helper's desk. */
const STAY = 3200
/** Hop speed across the floor, px per ms. */
const SPEED = 0.24

export class Walker {
  private desks = new Map<string, HTMLElement>()
  private blobs = new Map<string, HTMLElement>()
  private queues = new Map<string, string[]>()
  private busy = new Set<string>()
  private running = new Set<Animation>()
  private still = false
  private paused = false
  private stopped = false

  desk(id: string, el: HTMLElement | null): void {
    if (el) this.desks.set(id, el)
    else this.desks.delete(id)
  }

  /** Forgets a desk, if `el` is still the one kept for it. */
  undesk(id: string, el: HTMLElement): void {
    if (this.desks.get(id) === el) this.desks.delete(id)
  }

  blob(id: string, el: HTMLElement | null): void {
    if (el) this.blobs.set(id, el)
    else this.blobs.delete(id)
  }

  /** Forgets a blob, if `el` is still the one kept for it. */
  unblob(id: string, el: HTMLElement): void {
    if (this.blobs.get(id) === el) this.blobs.delete(id)
  }

  setStill(still: boolean): void {
    this.still = still
  }

  setPaused(paused: boolean): void {
    this.paused = paused
    for (const a of this.running) paused ? a.pause() : a.play()
  }

  stop(): void {
    this.stopped = true
    for (const a of this.running) a.cancel()
    this.running.clear()
  }

  /** `lead` goes over to `helper` once it is back from where it is now. */
  visit(lead: string, helper: string): void {
    const q = this.queues.get(lead) ?? []
    if (q.at(-1) === helper || q.length >= 3) return
    q.push(helper)
    this.queues.set(lead, q)
    if (!this.busy.has(lead)) void this.run(lead)
  }

  private async run(lead: string): Promise<void> {
    this.busy.add(lead)
    try {
      for (let next; (next = this.queues.get(lead)?.shift()); ) {
        // A walk waits while the office is out of sight: nobody sees it, and the rects are not there to measure.
        while (this.paused && !this.stopped) await wait(400)
        if (this.stopped) return
        await (this.still ? this.call(lead, next) : this.walk(lead, next))
      }
    } finally {
      this.busy.delete(lead)
    }
  }

  private play(el: HTMLElement, frames: Keyframe[], duration: number, easing = 'ease-in-out'): Promise<void> {
    const a = el.animate(frames, { duration, easing, fill: 'forwards' })
    if (this.paused) a.pause()
    this.running.add(a)
    return a.finished.then(
      () => void this.running.delete(a),
      () => void this.running.delete(a)
    )
  }

  /** Reduced motion: the visit shows at the helper's desk (it looks up) and the lead talks at its own. */
  private async call(lead: string, helper: string): Promise<void> {
    const from = this.desks.get(lead)
    const to = this.desks.get(helper)
    if (!from || !to) return
    to.dataset.visited = ''
    from.dataset.talking = ''
    await wait(STAY)
    delete to.dataset.visited
    delete from.dataset.talking
  }

  private async walk(lead: string, helper: string): Promise<void> {
    const from = this.desks.get(lead)
    const to = this.desks.get(helper)
    const blob = this.blobs.get(lead)
    if (!from || !to || !blob || from === to) return
    const a = from.getBoundingClientRect()
    const b = to.getBoundingClientRect()
    if (!a.width || !b.width) return
    // Stand at the helper's right, a little in front of its chair; get up out of the own chair first.
    const dx = b.left - a.left + b.width * 0.4
    const dy = b.top - a.top + b.width * 0.06
    const rise = -a.width * 0.16
    const hop = blob.querySelector<SVGGElement>('.o-mover')
    const at = (x: number, y: number): Keyframe => ({ transform: `translate(${x}px, ${y}px)` })
    from.dataset.walking = ''
    await this.play(blob, [at(0, 0), at(0, rise)], 280, 'cubic-bezier(.3,0,.3,1)')
    blob.dataset.up = ''
    hop?.classList.add('o-walk')
    const there = Math.min(2600, Math.max(700, Math.hypot(dx, dy - rise) / SPEED))
    await this.play(blob, [at(0, rise), at(dx, dy)], there)
    hop?.classList.remove('o-walk')
    from.dataset.talking = ''
    to.dataset.visited = ''
    await wait(STAY)
    delete from.dataset.talking
    delete to.dataset.visited
    hop?.classList.add('o-walk')
    await this.play(blob, [at(dx, dy), at(0, rise)], there)
    hop?.classList.remove('o-walk')
    delete blob.dataset.up
    await this.play(blob, [at(0, rise), at(0, 0)], 320, 'cubic-bezier(.3,0,.3,1)')
    for (const x of blob.getAnimations()) x.cancel()
    delete from.dataset.walking
  }
}
