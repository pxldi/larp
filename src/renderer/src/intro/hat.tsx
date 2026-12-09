// The hat from the app icon (build/larp.svg) as an animatable character, and the small API the intro and the
// setup steps use to make it look at things and react. The hat is a stack of nested layers so each movement has
// its own transform (fall, lean, tilt, breathe, squash), all animated with the Web Animations API: transforms run
// on the compositor and stay smooth while the app loads underneath. At rest the stage is the icon itself, so the
// intro can fly it into the title bar and hand over to the real icon without a crossfade.
import { useMemo } from 'react'
import { gaze } from './plan.mts'
import { anim, ended } from './waapi'
import './intro.css'

export type Reaction = 'cheer' | 'nod' | 'wince'
export type LookTarget = Element | { x: number; y: number } | null

/** The icon's units: build/larp.svg is 1024 × 1024. */
export const ICON = 1024
const INK = '#1b1c20'

/** Everything below is copied from build/larp.svg; test/hat-icon.test.mts fails when the two differ. */
const HAT = {
  /** The squircle behind the hat. */
  tile: { x: 48, size: 928, radius: 224 },
  shadow: { cx: 512, cy: 830, rx: 350, ry: 26, blur: 14, opacity: 0.55 },
  brimUnder: { d: 'M868 784C868 819.3 708.6 848 512 848C315.4 848 156 819.3 156 784C156 748.7 315.4 720 512 720C708.6 720 868 748.7 868 784Z', fill: '#a95a3b' },
  brimTop: { d: 'M163.3 771C196.8 741.9 340.2 720 512 720C683.8 720 827.2 741.9 860.7 771C827.2 800.1 683.8 822 512 822C340.2 822 196.8 800.1 163.3 771Z', fill: '#c46f4c' },
  coneBack: { d: 'M262 798C304 604 372 410 452 282C512 186 600 136 708 156C780 170 828 216 848 282C800 250 736 244 694 274C630 320 652 560 762 798Z', fill: '#c46f4c' },
  cone: {
    d: 'M796.9 198.9C805.8 213.1 812.8 228.9 818 246C770 214 706 208 664 238C600 284 622 524 732 762H270.1C312.5 580.2 377 402.1 452 282C512 186 600 136 708 156C743.7 162.9 773.5 177.7 796.9 198.9Z',
    fill: '#e08a65'
  },
  eyes: [
    { cx: 446.2, cy: 600, rx: 33.8, ry: 42.9, glint: { cx: 457.9, cy: 585.7, r: 12.3 } },
    { cx: 565.8, cy: 600, rx: 33.8, ry: 42.9, glint: { cx: 577.5, cy: 585.7, r: 12.3 } }
  ],
  mouth: { width: 19.5 },
  /** Where the hat stands: the middle of the brim's underside. Squash, breathing and leaning turn around it. */
  foot: { x: 512, y: 848 },
  /** The point between the eyes, where a look starts. */
  gazeFrom: { x: 506, y: 600 },
  /** How far the eyes may move when the hat looks somewhere. */
  look: 18
}

/** The mouth's moods, all with the same commands so the browser can morph between them. Rest is the icon's. */
export const SMILE = {
  rest: 'M464.4 693.6 q41.6 33.8 83.2 0',
  cheer: 'M450 684 q56 52 112 0',
  wince: 'M470 708 q36 -22 72 0'
}

const pct = (n: number): string => `${+(n * 100).toFixed(4)}%`
/** CSS box of an ellipse in icon units, in percent of a parent box (also in icon units). */
const place = (cx: number, cy: number, rx: number, ry: number, p = { x: 0, y: 0, w: ICON, h: ICON }): React.CSSProperties => ({
  position: 'absolute',
  left: pct((cx - rx - p.x) / p.w),
  top: pct((cy - ry - p.y) / p.h),
  width: pct((2 * rx) / p.w),
  height: pct((2 * ry) / p.h)
})
const FOOT = `${pct(HAT.foot.x / ICON)} ${pct(HAT.foot.y / ICON)}`

interface Parts {
  fall: HTMLDivElement
  lean: HTMLDivElement
  tilt: HTMLDivElement
  breathe: HTMLDivElement
  squash: HTMLDivElement
  face: HTMLDivElement
  eyes: HTMLDivElement[]
  mouth: SVGPathElement
  shadow: HTMLDivElement
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Live handle on the hat. Create it with `useHat()` and pass it to `<HatStage>`. */
export class Hat {
  private refs: Partial<Parts> & { eyes: HTMLDivElement[] } = { eyes: [] }
  stage: HTMLDivElement | null = null
  tile: HTMLDivElement | null = null
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private idling = false

  /** The element refs; the layers fill them in as React attaches them. */
  slot(): Partial<Parts> & { eyes: HTMLDivElement[] } {
    return this.refs
  }

  parts(): Parts | undefined {
    const p = this.refs
    return p.fall && p.lean && p.tilt && p.breathe && p.squash && p.face && p.mouth && p.shadow && p.eyes.length === 2 ? (p as Parts) : undefined
  }

  /** Pixels per icon unit at the stage's layout size. */
  unit(): number {
    return (this.stage?.offsetWidth ?? ICON) / ICON
  }

  /** Point the eyes at an element or a point in the window, and lean a little towards it; null looks ahead. */
  lookAt(target: LookTarget): void {
    const p = this.parts()
    if (!p) return
    let at: { x: number; y: number } | null = null
    if (target instanceof Element) {
      const r = target.getBoundingClientRect()
      at = { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    } else at = target
    let off = { x: 0, y: 0 }
    let lean = 0
    if (at) {
      const r = p.face.getBoundingClientRect()
      const eye = { x: r.x + (r.width * HAT.gazeFrom.x) / ICON, y: r.y + (r.height * HAT.gazeFrom.y) / ICON }
      off = gaze(eye, at, HAT.look)
      lean = (off.x / HAT.look) * 6
    }
    p.face.style.transform = `translate(${pct(off.x / ICON)}, ${pct(off.y / ICON)})`
    p.lean.style.transform = `rotate(${lean.toFixed(2)}deg)`
  }

  /** Close and open the eyes once, or twice. */
  blink(twice = false): void {
    for (const e of this.parts()?.eyes ?? [])
      anim(
        e,
        twice
          ? [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.1)', offset: 0.2 }, { transform: 'scaleY(1)', offset: 0.42 }, { transform: 'scaleY(0.1)', offset: 0.62 }, { transform: 'scaleY(1)' }]
          : [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.1)', offset: 0.4 }, { transform: 'scaleY(1)' }],
        { duration: twice ? 380 : 170, easing: 'ease-in-out', fill: 'none' }
      )
  }

  smile(mood: keyof typeof SMILE): void {
    this.parts()?.mouth.style.setProperty('d', `path('${SMILE[mood]}')`)
  }

  /** A hop on the spot: crouch, jump, stretch, land, settle. `height` in icon units. */
  hop(height = 90, delay = 0): Promise<void> {
    const p = this.parts()
    if (!p) return Promise.resolve()
    const h = height * this.unit()
    const d = 560
    anim(
      p.squash,
      [
        { transform: 'scale(1, 1)' },
        { transform: 'scale(1.14, 0.84)', offset: 0.16, easing: 'cubic-bezier(.3,0,.3,1)' },
        { transform: 'scale(0.9, 1.12)', offset: 0.34 },
        { transform: 'scale(1, 1)', offset: 0.55 },
        { transform: 'scale(1.12, 0.88)', offset: 0.78, easing: 'cubic-bezier(.3,0,.3,1)' },
        { transform: 'scale(1, 1)' }
      ],
      { duration: d, delay, fill: 'none' }
    )
    // The shadow stays on the ground and shrinks while the hat is up.
    anim(p.shadow, [{ transform: 'scale(1)', offset: 0.16 }, { transform: 'scale(0.7)', opacity: 0.5, offset: 0.48 }, { transform: 'scale(1)', offset: 0.78 }], {
      duration: d,
      delay,
      fill: 'none'
    })
    return ended(
      anim(
        p.fall,
        [
          { transform: 'translateY(0px)', offset: 0.16, easing: 'cubic-bezier(.2,.7,.4,1)' },
          { transform: `translateY(${-h}px)`, offset: 0.48, easing: 'cubic-bezier(.6,0,.8,.4)' },
          { transform: 'translateY(0px)', offset: 0.78 },
          { transform: 'translateY(0px)' }
        ],
        { duration: d, delay, fill: 'none' }
      )
    )
  }

  /** React to something: a cheer (a hop with a big smile), a nod (dip twice) or a wince (shrink and shiver). */
  async react(kind: Reaction): Promise<void> {
    const p = this.parts()
    if (!p) return
    if (kind === 'cheer') {
      this.smile('cheer')
      p.eyes.forEach((e) => anim(e, [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.55)', offset: 0.3 }, { transform: 'scaleY(0.55)', offset: 0.75 }, { transform: 'scaleY(1)' }], { duration: 700, fill: 'none' }))
      await this.hop()
      await wait(120)
      this.smile('rest')
      return
    }
    if (kind === 'nod') {
      const dip = { transform: 'translateY(3%) scale(1.04, 0.95)' }
      await ended(anim(p.squash, [{ transform: 'none' }, dip, { transform: 'none' }, dip, { transform: 'none' }], { duration: 640, easing: 'ease-in-out', fill: 'none' }))
      return
    }
    this.smile('wince')
    const r = (d: number): Keyframe => ({ transform: `rotate(${d}deg)` })
    anim(p.squash, [{ transform: 'none' }, { transform: 'scale(0.94, 0.9)', offset: 0.2 }, { transform: 'scale(0.94, 0.9)', offset: 0.7 }, { transform: 'none' }], { duration: 700, fill: 'none' })
    p.eyes.forEach((e) => anim(e, [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.3)', offset: 0.15 }, { transform: 'scaleY(0.3)', offset: 0.75 }, { transform: 'scaleY(1)' }], { duration: 700, fill: 'none' }))
    await ended(anim(p.tilt, [r(0), r(-5), r(4), r(-3), r(2), r(0)], { duration: 420, easing: 'ease-in-out', fill: 'none' }))
    await wait(280)
    this.smile('rest')
  }

  /** Breathe and blink now and then until told to stop. */
  idle(on: boolean): void {
    if (on === this.idling) return
    this.idling = on
    this.parts()?.breathe.classList.toggle('larp-breathe', on)
    if (!on) {
      for (const t of this.timers) clearTimeout(t)
      this.timers.clear()
      return
    }
    const next = (): void => {
      const t = setTimeout(() => {
        this.timers.delete(t)
        if (!this.idling) return
        this.blink(Math.random() < 0.2)
        next()
      }, 1600 + Math.random() * 2600)
      this.timers.add(t)
    }
    next()
  }

  /** Cancel every running animation on the stage (skip, unmount). */
  stop(): void {
    this.idle(false)
    for (const a of this.stage?.getAnimations({ subtree: true }) ?? []) a.cancel()
  }
}

export function useHat(): Hat {
  return useMemo(() => new Hat(), [])
}

/** The squircle behind the hat: the icon's tile. */
function Tile({ rig, shown }: { rig: Hat; shown: boolean }) {
  const t = HAT.tile
  return (
    <div
      ref={(el) => void (rig.tile = el)}
      className="absolute"
      style={{
        ...place(t.x + t.size / 2, t.x + t.size / 2, t.size / 2, t.size / 2),
        borderRadius: pct(t.radius / t.size),
        opacity: shown ? 1 : 0,
        background:
          'radial-gradient(90% 90% at 30% 20%, rgb(224 138 101 / 0.18), rgb(224 138 101 / 0)), linear-gradient(#23242a, #131417)',
        boxShadow: 'inset 0 0 0 1px rgb(255 255 255 / 0.07)'
      }}
    />
  )
}

/** The tile and the hat at `size` px. With `tile` false the tile starts hidden. */
export function HatStage({ rig, size, tile = true, className }: { rig: Hat; size: number; tile?: boolean; className?: string }) {
  const refs = rig.slot()
  const s = HAT.shadow
  return (
    <div ref={(el) => void (rig.stage = el)} data-hat className={`relative ${className ?? ''}`} style={{ width: size, height: size }}>
      <Tile rig={rig} shown={tile} />
      <div
        ref={(el) => void (refs.shadow = el ?? undefined)}
        className="rounded-[50%] bg-black"
        style={{ ...place(s.cx, s.cy, s.rx, s.ry), opacity: s.opacity, filter: `blur(${(s.blur * size) / ICON}px)` }}
      />
      <div ref={(el) => void (refs.fall = el ?? undefined)} className="absolute inset-0">
        <div ref={(el) => void (refs.lean = el ?? undefined)} className="absolute inset-0" style={{ transformOrigin: FOOT, transition: 'transform 320ms cubic-bezier(.3,.7,.3,1)' }}>
          <div ref={(el) => void (refs.tilt = el ?? undefined)} className="absolute inset-0" style={{ transformOrigin: FOOT }}>
            <div ref={(el) => void (refs.breathe = el ?? undefined)} className="absolute inset-0" style={{ transformOrigin: FOOT }}>
              <div ref={(el) => void (refs.squash = el ?? undefined)} className="absolute inset-0" style={{ transformOrigin: FOOT }}>
                <svg className="absolute inset-0 size-full" viewBox={`0 0 ${ICON} ${ICON}`}>
                  {[HAT.brimUnder, HAT.brimTop, HAT.coneBack, HAT.cone].map((p) => (
                    <path key={p.d} d={p.d} fill={p.fill} />
                  ))}
                </svg>
                <div ref={(el) => void (refs.face = el ?? undefined)} className="absolute inset-0" style={{ transition: 'transform 260ms cubic-bezier(.3,.7,.3,1)' }}>
                  {HAT.eyes.map((e, i) => (
                    <div
                      key={i}
                      ref={(el) => {
                        if (el) refs.eyes[i] = el
                      }}
                      style={{ ...place(e.cx, e.cy, e.rx, e.ry), transformOrigin: '50% 50%' }}
                    >
                      <div className="absolute inset-0 rounded-[50%]" style={{ background: INK }} />
                      <div
                        className="rounded-[50%] bg-white"
                        style={place(e.glint.cx, e.glint.cy, e.glint.r, e.glint.r, { x: e.cx - e.rx, y: e.cy - e.ry, w: 2 * e.rx, h: 2 * e.ry })}
                      />
                    </div>
                  ))}
                  <svg className="absolute inset-0 size-full overflow-visible" viewBox={`0 0 ${ICON} ${ICON}`}>
                    <path
                      ref={(el) => void (refs.mouth = el ?? undefined)}
                      d={SMILE.rest}
                      fill="none"
                      stroke={INK}
                      strokeWidth={HAT.mouth.width}
                      strokeLinecap="round"
                      style={{ transition: 'd 220ms cubic-bezier(.3,.7,.3,1)' }}
                    />
                  </svg>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
