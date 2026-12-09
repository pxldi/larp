// The three blobs as animatable parts, and the small API the onboarding steps use to make them
// look at things and react. Every blob is a stack of nested layers so each movement has its own
// transform (fall, tilt, breathe, squash), all animated with the Web Animations API: transforms run on
// the compositor and stay smooth while the app loads underneath.
import { useMemo } from 'react'
import icon from '../../../../build/larp.svg'
import { BLOBS, boxOf, ICON, INK, KINDS, place, SMILE, STAGE, TILE, type BlobKind } from './geometry'
import { gaze } from './plan.mts'
import { anim, ended } from './waapi'
import './intro.css'

export type Reaction = 'cheer' | 'nod' | 'wince'
export type LookTarget = Element | { x: number; y: number } | null

interface Parts {
  fall: HTMLDivElement
  tilt: HTMLDivElement
  breathe: HTMLDivElement
  squash: HTMLDivElement
  face: HTMLDivElement
  eyes: HTMLDivElement[]
  mouth?: SVGPathElement
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Live handle on a stage of blobs. Create it with `useBlobs()` and pass it to `<BlobStage>`. */
export class Blobs {
  private slots: Partial<Record<BlobKind, Partial<Parts> & { eyes: HTMLDivElement[] }>> = {}
  stage: HTMLDivElement | null = null
  tile: HTMLDivElement | null = null
  /** The app icon over the blobs, hidden until the blobs become it (`crown` in choreo.ts). */
  hat: HTMLImageElement | null = null
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private idling = false

  /** The element refs of one blob; its layers fill them in as React attaches them. */
  slot(kind: BlobKind): Partial<Parts> & { eyes: HTMLDivElement[] } {
    return (this.slots[kind] ??= { eyes: [] })
  }

  part(kind: BlobKind): Parts | undefined {
    const p = this.slots[kind]
    return p?.fall && p.tilt && p.breathe && p.squash && p.face && p.eyes.length === 2 ? (p as Parts) : undefined
  }

  /** Where a blob's centre sits at rest, in window coordinates (wherever it is right now). */
  home(kind: BlobKind): { x: number; y: number } {
    const r = this.stage?.getBoundingClientRect()
    if (!r) return { x: 0, y: 0 }
    const b = BLOBS[kind].body
    return { x: r.x + (b.cx / ICON) * r.width, y: r.y + (b.cy / ICON) * r.height }
  }

  /** Pixels per icon unit at the stage's layout size. */
  unit(): number {
    return (this.stage?.offsetWidth ?? ICON) / ICON
  }

  private each(who: BlobKind[] | undefined, f: (p: Parts, kind: BlobKind, i: number) => void): void {
    ;(who ?? KINDS).forEach((k, i) => {
      const p = this.part(k)
      if (p) f(p, k, i)
    })
  }

  /** Point the eyes at an element or a point in the window; null looks straight ahead. */
  lookAt(target: LookTarget, who?: BlobKind[]): void {
    let at: { x: number; y: number } | null = null
    if (target instanceof Element) {
      const r = target.getBoundingClientRect()
      at = { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    } else at = target
    this.each(who, (p, kind) => {
      const s = BLOBS[kind]
      let off = { x: 0, y: 0 }
      if (at) {
        const r = p.face.getBoundingClientRect()
        const eye = { x: r.x + r.width * ((s.eyes[0].cx + s.eyes[1].cx) / 2 - boxOf(s.body).x) / boxOf(s.body).w, y: r.y + r.height * (s.eyes[0].cy - boxOf(s.body).y) / boxOf(s.body).h }
        off = gaze(eye, at, s.look)
      }
      // The face sits inside the blob's tilt: turn the offset back so the eyes move in window terms.
      const a = (-s.tilt.deg * Math.PI) / 180
      const x = off.x * Math.cos(a) - off.y * Math.sin(a)
      const y = off.x * Math.sin(a) + off.y * Math.cos(a)
      p.face.style.transform = `translate(${(x / (2 * s.body.rx)) * 100}%, ${(y / (2 * s.body.ry)) * 100}%)`
    })
  }

  /** Close and open the eyes once. */
  blink(who?: BlobKind[], twice = false): void {
    this.each(who, (p) => {
      for (const e of p.eyes)
        anim(
          e,
          twice
            ? [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.1)', offset: 0.2 }, { transform: 'scaleY(1)', offset: 0.42 }, { transform: 'scaleY(0.1)', offset: 0.62 }, { transform: 'scaleY(1)' }]
            : [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.1)', offset: 0.4 }, { transform: 'scaleY(1)' }],
          { duration: twice ? 380 : 170, easing: 'ease-in-out', fill: 'none' }
        )
    })
  }

  /** Eyes shut (falling) or open. */
  eyesShut(shut: boolean, who?: BlobKind[]): void {
    this.each(who, (p) => {
      for (const e of p.eyes) anim(e, [{ transform: shut ? 'scaleY(0.12)' : 'scaleY(1)' }], { duration: shut ? 90 : 160, easing: 'ease-out' })
    })
  }

  smile(mood: keyof typeof SMILE): void {
    this.part('clay')?.mouth?.style.setProperty('d', `path('${SMILE[mood]}')`)
  }

  /** A hop on the spot: crouch, jump, stretch, land, settle. `height` in icon units. */
  hop(kind: BlobKind, height = 46, delay = 0): Promise<void> {
    const p = this.part(kind)
    if (!p) return Promise.resolve()
    const h = height * this.unit()
    const d = 520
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

  /** React to something: a cheer (all hop, big smile), a nod (dip twice) or a wince (shrink and shiver). */
  async react(kind: Reaction, who?: BlobKind[]): Promise<void> {
    if (kind === 'cheer') {
      this.smile('cheer')
      const hops: Promise<void>[] = []
      this.each(who, (_p, k, i) => hops.push(this.hop(k, k === 'clay' ? 40 : 52, i * 90)))
      this.each(who, (p) => p.eyes.forEach((e) => anim(e, [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.55)', offset: 0.3 }, { transform: 'scaleY(0.55)', offset: 0.75 }, { transform: 'scaleY(1)' }], { duration: 700, fill: 'none' })))
      await Promise.all(hops)
      await wait(120)
      this.smile('rest')
      return
    }
    if (kind === 'nod') {
      const all: Promise<void>[] = []
      this.each(who, (p, _k, i) => {
        const dip = { transform: 'translateY(6%) scale(1.03, 0.95)' }
        all.push(
          ended(
            anim(p.squash, [{ transform: 'none' }, dip, { transform: 'none' }, dip, { transform: 'none' }], {
              duration: 640,
              delay: i * 50,
              easing: 'ease-in-out',
              fill: 'none'
            })
          )
        )
      })
      await Promise.all(all)
      return
    }
    this.smile('wince')
    const all: Promise<void>[] = []
    this.each(who, (p, k) => {
      const base = BLOBS[k].tilt.deg
      const r = (d: number): Keyframe => ({ transform: `rotate(${base + d}deg)` })
      all.push(ended(anim(p.tilt, [r(0), r(-5), r(4), r(-3), r(2), r(0)], { duration: 420, easing: 'ease-in-out', fill: 'none' })))
      anim(p.squash, [{ transform: 'none' }, { transform: 'scale(0.92, 0.95)', offset: 0.2 }, { transform: 'scale(0.92, 0.95)', offset: 0.7 }, { transform: 'none' }], { duration: 700, fill: 'none' })
      p.eyes.forEach((e) => anim(e, [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.3)', offset: 0.15 }, { transform: 'scaleY(0.3)', offset: 0.75 }, { transform: 'scaleY(1)' }], { duration: 700, fill: 'none' }))
    })
    await Promise.all(all)
    await wait(280)
    this.smile('rest')
  }

  /** Breathe and blink now and then until told to stop. */
  idle(on: boolean): void {
    if (on === this.idling) return
    this.idling = on
    this.each(undefined, (p) => p.breathe.classList.toggle('larp-breathe', on))
    if (!on) {
      for (const t of this.timers) clearTimeout(t)
      this.timers.clear()
      return
    }
    const next = (kind: BlobKind): void => {
      const t = setTimeout(() => {
        this.timers.delete(t)
        if (!this.idling) return
        this.blink([kind], Math.random() < 0.2)
        next(kind)
      }, 1600 + Math.random() * 2600)
      this.timers.add(t)
    }
    KINDS.forEach(next)
  }

  /** Cancel every running animation on the stage (skip, unmount). */
  stop(): void {
    this.idle(false)
    for (const a of this.stage?.getAnimations({ subtree: true }) ?? []) a.cancel()
  }
}

export function useBlobs(): Blobs {
  return useMemo(() => new Blobs(), [])
}

function Blob({ kind, rig }: { kind: BlobKind; rig: Blobs }) {
  const s = BLOBS[kind]
  const box = boxOf(s.body)
  const origin = `${((s.tilt.x - box.x) / box.w) * 100}% ${((s.tilt.y - box.y) / box.h) * 100}%`
  const refs = rig.slot(kind)
  return (
    <div
      data-blob={kind}
      ref={(el) => void (refs.fall = el ?? undefined)}
      style={place(s.body, STAGE)}
    >
      <div ref={(el) => void (refs.tilt = el ?? undefined)} className="absolute inset-0" style={{ transform: `rotate(${s.tilt.deg}deg)`, transformOrigin: origin }}>
        <div ref={(el) => void (refs.breathe = el ?? undefined)} className="absolute inset-0" style={{ transformOrigin: '50% 100%', animationDelay: `${-KINDS.indexOf(kind) * 700}ms` }}>
          <div ref={(el) => void (refs.squash = el ?? undefined)} className="absolute inset-0" style={{ transformOrigin: '50% 100%' }}>
            <div className="absolute inset-0 rounded-[50%]" style={{ background: s.color }} />
            <div
              ref={(el) => void (refs.face = el ?? undefined)}
              className="absolute inset-0"
              style={{ transition: 'transform 260ms cubic-bezier(.3,.7,.3,1)' }}
            >
              {s.eyes.map((e, i) => (
                <div
                  key={i}
                  ref={(el) => {
                    if (el) refs.eyes[i] = el
                  }}
                  style={{ ...place(e, box), transformOrigin: '50% 50%' }}
                >
                  <div className="absolute inset-0 rounded-[50%]" style={{ background: INK }} />
                  <div className="rounded-[50%] bg-white" style={place(s.glints[i], boxOf(e))} />
                </div>
              ))}
              {s.smile && (
                <svg className="absolute inset-0 size-full overflow-visible" viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}>
                  <path
                    ref={(el) => void (refs.mouth = el ?? undefined)}
                    d={s.smile.d}
                    fill="none"
                    stroke={INK}
                    strokeWidth={s.smile.width}
                    strokeLinecap="round"
                    style={{ transition: 'd 220ms cubic-bezier(.3,.7,.3,1)' }}
                  />
                </svg>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** The squircle the blobs sit on: the app icon's tile (build/larp.svg). */
function Tile({ rig, shown }: { rig: Blobs; shown: boolean }) {
  const r = `${(TILE.radius / TILE.size) * 100}%`
  return (
    <div
      ref={(el) => void (rig.tile = el)}
      className="absolute"
      style={{
        ...place({ cx: ICON / 2, cy: ICON / 2, rx: TILE.size / 2, ry: TILE.size / 2 }, STAGE),
        borderRadius: r,
        opacity: shown ? 1 : 0,
        background:
          'radial-gradient(90% 90% at 30% 20%, rgb(224 138 101 / 0.18), rgb(224 138 101 / 0)), linear-gradient(#23242a, #131417)',
        boxShadow: 'inset 0 0 0 1px rgb(255 255 255 / 0.07)'
      }}
    />
  )
}

/** The tile and blobs at `size` px; with `tile` false the tile starts hidden, with `hat` the app icon
 * starts shown over them. */
export function BlobStage({ rig, size, tile = true, hat = false, className }: { rig: Blobs; size: number; tile?: boolean; hat?: boolean; className?: string }) {
  return (
    <div ref={(el) => void (rig.stage = el)} className={`relative ${className ?? ''}`} style={{ width: size, height: size }}>
      <Tile rig={rig} shown={tile} />
      {KINDS.map((k) => (
        <Blob key={k} kind={k} rig={rig} />
      ))}
      <img
        ref={(el) => void (rig.hat = el)}
        src={icon}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 size-full"
        style={{ opacity: hat ? 1 : 0 }}
      />
    </div>
  )
}
