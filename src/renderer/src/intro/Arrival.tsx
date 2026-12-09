// The hat on every start: the loading screen, or on the first start the full intro. Rendered next to
// <App/>, which loads underneath from the first frame; the overlay never holds the app back.
import { motion } from 'motion/react'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Kbd } from '@/components/ui/kbd'
import { drop, findLogo, flyHome, hide, settle, showTile } from './choreo'
import { type Hat, HatStage, useHat } from './hat'
import { arrival, type Arrival as Mode, INTRO_KEY, TIMING } from './plan.mts'
import { anim, ended } from './waapi'
import { TAGLINE } from '../../../../shared/brand.mts'
import { Wordmark } from '@/components/Brand'

/** What the onboarding steps get once "Get started" is pressed. */
export interface SetupContext {
  /** The hat above the steps: `lookAt` the field being filled, `react('cheer' | 'nod' | 'wince')`. */
  hat: Hat
  /** Leave the onboarding: the hat flies into the title bar and the app shows. */
  done: () => void
}
export type Setup = (ctx: SetupContext) => ReactNode

/** Decided once, before App runs its first boot (which writes `board-added`). */
const MODE: Mode = (() => {
  const q = new URLSearchParams(location.search)
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  let introState: string | null = null
  let usedBefore = false
  try {
    introState = localStorage.getItem(INTRO_KEY)
    usedBefore = localStorage.getItem('board-added') != null
  } catch {
    /* storage off: the loader */
    return 'loader'
  }
  const mode = arrival({ replay: q.get('intro') === '1', demo: q.get('demo') === '1', reload: nav?.type === 'reload', introState, usedBefore })
  try {
    // Pending until the intro is finished, so quitting halfway brings it back next time.
    if (mode === 'intro' && introState == null) localStorage.setItem(INTRO_KEY, 'pending')
    if (mode === 'loader' && introState == null && usedBefore) localStorage.setItem(INTRO_KEY, 'done')
  } catch {
    /* ignore */
  }
  return mode
})()

/** This start plays the first-start intro, which shows the setup steps itself. */
export const firstStart = MODE === 'intro'

/** Resolves once App has its boot data (it fires `larp:booted`) and the page has stopped changing for
 * a moment, so the board's cached snapshot is in. */
const appReady: Promise<void> = new Promise((resolve) => {
  let quiet: ReturnType<typeof setTimeout> | undefined
  let soft: ReturnType<typeof setTimeout> | undefined
  let mo: MutationObserver | undefined
  let booted = false
  const done = (): void => {
    mo?.disconnect()
    clearTimeout(quiet)
    clearTimeout(soft)
    clearTimeout(cap)
    performance.mark('larp:ready')
    resolve()
  }
  const cap = setTimeout(done, TIMING.cap)
  const poke = (): void => {
    if (!booted) return
    clearTimeout(quiet)
    quiet = setTimeout(done, TIMING.quiet)
    // A page that keeps changing (a spinner) counts as ready a while after the boot.
    soft ??= setTimeout(done, 700)
  }
  if (MODE === 'none') return resolve()
  addEventListener(
    'larp:booted',
    () => {
      booted = true
      const root = document.getElementById('root')
      if (root) {
        mo = new MutationObserver((list) => {
          if (list.some((m) => !(m.target instanceof Element && m.target.closest('[data-arrival]')))) poke()
        })
        mo.observe(root, { childList: true, subtree: true })
      }
      poke()
    },
    { once: true }
  )
})

const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export function Arrival({ setup }: { setup?: Setup }) {
  const [mode, setMode] = useState(MODE)
  if (mode === 'none') return null
  const done = (): void => setMode('none')
  return mode === 'intro' ? <Intro setup={setup} onDone={done} /> : <Loader onDone={done} />
}

/** Hide the real icon while the hat flies onto it, then hand over. The tile grows in behind the hat on the way if
 * it is not there yet, so what arrives is the icon itself. */
async function land(rig: Hat, x: HTMLElement, y: HTMLElement, fromLanding = false): Promise<void> {
  const target = findLogo()
  if (target) target.style.visibility = 'hidden'
  performance.mark('larp:fly')
  try {
    await Promise.all([flyHome(rig, x, y, target, fromLanding), rig.tile && getComputedStyle(rig.tile).opacity === '1' ? null : showTile(rig, 320)])
    // The real icon under the landed hat, which fades: the same picture, only sharper, since the browser drew the
    // hat large and shrank it, and the mouth's thin line gets lost that way.
    if (target) {
      target.style.visibility = ''
      await ended(anim(x, [{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'ease-out' }))
    }
  } finally {
    if (target) target.style.visibility = ''
    performance.mark('larp:home')
  }
}

/** The backdrop going away while the hat flies home: slow at first and done as it touches down, so the
 * app comes up behind it instead of ahead of it. */
function reveal(el: HTMLElement, ms: number): Promise<void> {
  el.style.pointerEvents = 'none'
  return ended(anim(el, [{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: TIMING.revealEase }))
}

function fadeOut(el: HTMLElement, ms: number): Promise<void> {
  el.style.pointerEvents = 'none'
  return ended(anim(el, [{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-out' }))
}

function Loader({ onDone }: { onDone: () => void }) {
  const rig = useHat()
  const [reduced] = useState(reducedMotion)
  const root = useRef<HTMLDivElement>(null)
  const backdrop = useRef<HTMLDivElement>(null)
  const x = useRef<HTMLDivElement>(null)
  const y = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    let alive = true
    const live = (): boolean => alive
    let ready = false
    let settled = false
    if (reduced) {
      anim(y.current!, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' })
      void appReady.then(async () => {
        if (!alive) return
        await fadeOut(root.current!, 220)
        if (alive) onDone()
      })
      return () => void (alive = false)
    }
    hide(rig)
    const landed = drop(rig, { delay: 0, dur: TIMING.drop, rebound: 40, alive: live, linger: () => !ready }).then(() => {
      performance.mark('larp:landed')
      settled = !ready
      if (alive && !ready) rig.idle(true)
    })
    void appReady.then(async () => {
      if (!alive) return
      ready = true
      root.current!.style.pointerEvents = 'none'
      // Landed before the app was ready: it idled, so ease it back first. Otherwise it takes off from the
      // landing.
      const idled = settled
      await landed
      if (!alive) return
      performance.mark('larp:reveal')
      const shown = reveal(backdrop.current!, (idled ? TIMING.settle : 0) + TIMING.fly)
      if (idled) {
        rig.idle(false)
        await settle(rig, TIMING.settle)
        if (!alive) return
      }
      await Promise.all([land(rig, x.current!, y.current!, !idled), shown])
      if (alive) onDone()
    })
    return () => {
      alive = false
      rig.stop()
    }
  }, [rig, reduced, onDone])

  return (
    <div ref={root} data-arrival="loader" className="fixed inset-0 z-[60] grid place-items-center">
      <div ref={backdrop} className="absolute inset-0 bg-bg" />
      <div ref={y} className="relative">
        <div ref={x}>
          <HatStage rig={rig} size={120} tile={reduced} />
        </div>
      </div>
    </div>
  )
}

type Phase = 'show' | 'welcome' | 'setup' | 'leaving'

function Intro({ setup, onDone }: { setup?: Setup; onDone: () => void }) {
  const rig = useHat()
  const [reduced] = useState(reducedMotion)
  const [phase, setPhase] = useState<Phase>(reduced ? 'welcome' : 'show')
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const root = useRef<HTMLDivElement>(null)
  const backdrop = useRef<HTMLDivElement>(null)
  const glow = useRef<HTMLDivElement>(null)
  const x = useRef<HTMLDivElement>(null)
  const y = useRef<HTMLDivElement>(null)
  const skipRef = useRef<() => void>(() => {})
  /** The steps showed: the stage stays small until it has flown home. */
  const [small, setSmall] = useState(false)

  // The opening: the hat drops in with its eyes shut, opens them, looks around, finds you, and hops; the tile grows
  // behind it and it is the app icon. A key or a click skips to the end.
  useLayoutEffect(() => {
    if (reduced) {
      anim(root.current!, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' })
      return
    }
    let alive = true
    const live = (): boolean => alive
    const t0 = performance.now()
    // The window opens on the plain background; the glow comes up slowly while the hat arrives and is full when it
    // greets you, so nothing arrives ahead of it.
    anim(glow.current!, [{ opacity: 0 }, { opacity: 1 }], { duration: TIMING.glow, easing: 'cubic-bezier(0.33, 0, 0.2, 1)', fill: 'both' })
    const until = async (ms: number): Promise<void> => {
      await sleep(t0 + ms - performance.now())
      if (!alive) throw new Error('skipped')
    }
    /** A point beside the hat, `dx` px to the left or right of it and a little above its eyes. */
    const beside = (dx: number): { x: number; y: number } => {
      const r = rig.stage!.getBoundingClientRect()
      return { x: r.x + r.width / 2 + dx, y: r.y + r.height * 0.5 }
    }
    skipRef.current = () => {
      if (!alive) return
      alive = false
      rig.stop()
      rig.smile('rest')
      rig.lookAt(null)
      void showTile(rig, 260)
      setPhase('welcome')
    }
    // Hidden until its turn; the drop takes over from there.
    hide(rig)
    void (async () => {
      try {
        // Times in ms from the start, so a slow step cannot push the rest back.
        await until(150)
        void drop(rig, { delay: 0, dur: 500, rebound: 70, squash: 1.3, shut: true, alive: live })
        await until(1150)
        rig.lookAt(beside(-320))
        await until(1550)
        rig.lookAt(beside(320))
        await until(1950)
        rig.lookAt(null)
        await until(2100)
        rig.blink(true)
        await until(2500)
        const cheer = rig.react('cheer')
        await until(2750)
        await showTile(rig, 620)
        await cheer
        if (!alive) return
        alive = false
        performance.mark('larp:welcome')
        setPhase('welcome')
      } catch {
        /* skipped */
      }
    })()
    return () => {
      alive = false
      rig.stop()
    }
  }, [rig, reduced])

  // Keys belong to the intro while it shows; the app underneath must not get them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (root.current?.contains(e.target as Node) && phaseRef.current === 'setup') return
      if (phaseRef.current === 'show') {
        e.preventDefault()
        skipRef.current()
      } else if (!root.current?.contains(e.target as Node)) e.preventDefault()
      if (!root.current?.contains(e.target as Node)) e.stopPropagation()
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [])

  // On the welcome screen the hat breathes, blinks and follows the pointer.
  useEffect(() => {
    if (phase !== 'welcome' && phase !== 'setup') return
    if (reduced) return
    rig.idle(true)
    let raf = 0
    const move = (e: PointerEvent): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => rig.lookAt({ x: e.clientX, y: e.clientY }))
    }
    const away = (): void => rig.lookAt(null)
    if (phase === 'welcome') {
      addEventListener('pointermove', move)
      document.documentElement.addEventListener('pointerleave', away)
    }
    return () => {
      cancelAnimationFrame(raf)
      removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', away)
    }
  }, [phase, rig, reduced])

  const leave = async (): Promise<void> => {
    if (phaseRef.current === 'leaving') return
    setPhase('leaving')
    try {
      localStorage.setItem(INTRO_KEY, 'done')
    } catch {
      /* ignore */
    }
    rig.lookAt(null)
    await appReady
    if (reduced) {
      await fadeOut(root.current!, 260)
      onDone()
      return
    }
    const shown = reveal(backdrop.current!, TIMING.settle + TIMING.fly)
    root.current!.style.pointerEvents = 'none'
    rig.idle(false)
    await settle(rig, TIMING.settle)
    await Promise.all([land(rig, x.current!, y.current!), shown])
    onDone()
  }

  const start = async (): Promise<void> => {
    if (phaseRef.current !== 'welcome') return
    // The hat cheers, then moves up to follow the steps.
    if (!reduced) await rig.react('cheer')
    if (setup) {
      setSmall(true)
      setPhase('setup')
    } else void leave()
  }

  const fade = (delay: number) =>
    ({
      initial: { opacity: 0, y: 8 },
      animate: phase === 'leaving' ? { opacity: 0, y: 0, transition: { duration: 0.16 } } : { opacity: 1, y: 0 },
      transition: { duration: 0.42, delay, ease: [0.2, 0.7, 0.3, 1] }
    }) as const

  return (
    <div
      ref={root}
      data-arrival="intro"
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center"
      onPointerDown={() => phaseRef.current === 'show' && skipRef.current()}
    >
      <div ref={backdrop} className="grain absolute inset-0 bg-bg">
        <div ref={glow} className="glow-field absolute inset-0" style={{ '--glow-shape': '75% 65% at 50% 42%' } as React.CSSProperties} />
      </div>
      <div ref={y} className="relative">
        <div ref={x}>
          {/* Smaller while the steps show under it, so the card fits. */}
          <motion.div
            animate={small ? { scale: 0.56, marginTop: -39, marginBottom: -39 } : { scale: 1, marginTop: 0, marginBottom: 0 }}
            transition={{ duration: 0.5, ease: [0.2, 0.7, 0.3, 1] }}
          >
            <HatStage rig={rig} size={176} tile={reduced} />
          </motion.div>
        </div>
      </div>
      <div className={`relative flex flex-col items-center ${small ? 'mt-4' : 'mt-7 min-h-[150px]'}`}>
        {(phase === 'welcome' || phase === 'leaving') && (
          <>
            <motion.h1 {...fade(0)} className="text-fg">
              <Wordmark caps={30} />
            </motion.h1>
            <motion.p {...fade(0.04)} className="mt-2 text-[12px] font-medium tracking-[0.02em] text-fg-3">
              {TAGLINE}
            </motion.p>
            <motion.p {...fade(0.08)} className="mt-1.5 max-w-[420px] text-balance text-center text-[13.5px] leading-relaxed text-fg-2">
              Your agent sessions keep running, side by side, next to your boards and pipelines.
            </motion.p>
            <motion.div {...fade(0.18)} className="mt-7 flex items-center gap-2.5">
              <button
                autoFocus
                onClick={() => void start()}
                className="no-drag h-9 rounded-lg bg-brand px-5 text-[13px] font-medium text-white shadow-[0_1px_2px_rgb(0_0_0/0.2)] outline-none transition-[background-color,transform] hover:bg-brand/90 focus-visible:ring-[3px] focus-visible:ring-ring active:scale-[0.97]"
              >
                Get started
              </button>
              <Kbd>↵</Kbd>
            </motion.div>
          </>
        )}
        {phase === 'setup' && setup?.({ hat: rig, done: () => void leave() })}
      </div>
    </div>
  )
}
