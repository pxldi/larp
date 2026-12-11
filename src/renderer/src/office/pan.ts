// The office floor as a 2D surface: drag it (or use the wheel / trackpad) to look around, no scrollbars. The
// world inside is moved with a transform written straight to the element, so panning renders nothing in React.
// A drag that moved does not count as a click on the desk it started on.

/** Pixels a press may move before it is a drag. */
const SLOP = 4

export class Pan {
  private x = 0
  private y = 0
  private moved = false
  private start: { px: number; py: number; x: number; y: number; id: number } | null = null

  constructor(
    private floor: HTMLElement,
    private world: HTMLElement
  ) {}

  /** Starts listening; returns the function that stops. */
  attach(): () => void {
    const f = this.floor
    const down = (e: PointerEvent): void => {
      if (e.button !== 0) return
      this.start = { px: e.clientX, py: e.clientY, x: this.x, y: this.y, id: e.pointerId }
      this.moved = false
    }
    const move = (e: PointerEvent): void => {
      const s = this.start
      if (!s || e.pointerId !== s.id) return
      const dx = e.clientX - s.px
      const dy = e.clientY - s.py
      if (!this.moved && Math.hypot(dx, dy) < SLOP) return
      if (!this.moved) {
        this.moved = true
        f.setPointerCapture(e.pointerId)
        f.dataset.dragging = ''
      }
      this.to(s.x + dx, s.y + dy)
    }
    const up = (e: PointerEvent): void => {
      if (!this.start || e.pointerId !== this.start.id) return
      this.start = null
      delete f.dataset.dragging
      if (f.hasPointerCapture(e.pointerId)) f.releasePointerCapture(e.pointerId)
    }
    // The click that ends a drag opens nothing.
    const click = (e: MouseEvent): void => {
      if (!this.moved) return
      this.moved = false
      e.stopPropagation()
      e.preventDefault()
    }
    const wheel = (e: WheelEvent): void => {
      if (e.ctrlKey) return
      e.preventDefault()
      this.to(this.x - (e.shiftKey ? e.deltaY : e.deltaX), this.y - (e.shiftKey ? 0 : e.deltaY))
    }
    f.addEventListener('pointerdown', down)
    f.addEventListener('pointermove', move)
    f.addEventListener('pointerup', up)
    f.addEventListener('pointercancel', up)
    f.addEventListener('click', click, true)
    f.addEventListener('wheel', wheel, { passive: false })
    const ro = new ResizeObserver(() => this.to(this.x, this.y))
    ro.observe(f)
    ro.observe(this.world)
    this.to(0, 0)
    return () => {
      ro.disconnect()
      f.removeEventListener('pointerdown', down)
      f.removeEventListener('pointermove', move)
      f.removeEventListener('pointerup', up)
      f.removeEventListener('pointercancel', up)
      f.removeEventListener('click', click, true)
      f.removeEventListener('wheel', wheel)
    }
  }

  /** Move the world to `x`, `y`, kept so it never leaves the floor; a world smaller than the floor sits centred. */
  to(x: number, y: number): void {
    const fw = this.floor.clientWidth
    const fh = this.floor.clientHeight
    const ww = this.world.offsetWidth
    const wh = this.world.offsetHeight
    this.x = ww <= fw ? (fw - ww) / 2 : Math.min(0, Math.max(fw - ww, x))
    this.y = wh <= fh ? (fh - wh) / 2 : Math.min(0, Math.max(fh - wh, y))
    this.world.style.transform = `translate3d(${this.x}px, ${this.y}px, 0)`
    // The floor's tiles move along, so the floor itself seems to move.
    this.floor.style.backgroundPosition = `${this.x}px ${this.y}px`
    if (ww > fw || wh > fh) this.floor.dataset.pannable = ''
    else delete this.floor.dataset.pannable
  }
}
