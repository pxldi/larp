// The setup outside the first-start intro: opened from the palette, the title bar or the empty board, and once
// by itself for an install that has no board yet. Its own small stage of blobs sits above the steps.
import { motion } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BlobStage, useBlobs } from '../intro/blobs'
import { drop } from '../intro/choreo'
import { KINDS } from '../intro/geometry'
import { anim, ended } from '../intro/waapi'
import { lookOf } from './parts'
import { preloadAgents } from './step-bodies'
import { Steps } from './Steps'
import { closeSetup, markSetupDone, openSetup, setupDone, type StepId, useSetupOpen } from './store'

const demo = new URLSearchParams(location.search).get('demo') === '1'

/** Open the setup by itself once: no board configured, trackers.json readable, not the demo, not done before. */
function useFirstOpen(intro: boolean): void {
  useEffect(() => {
    if (intro || demo || setupDone()) return
    let alive = true
    const check = async (): Promise<void> => {
      const l = await window.board.trackers().catch(() => null)
      if (!alive || !l || l.error || l.trackers.length) return
      // After the loading screen.
      for (let i = 0; i < 40 && document.querySelector('[data-arrival]'); i++) await new Promise((r) => setTimeout(r, 150))
      if (alive && !setupDone()) openSetup()
    }
    addEventListener('wusel:booted', () => void check(), { once: true })
    return () => {
      alive = false
    }
  }, [intro])
}

export function SetupHost({ intro }: { intro: boolean }) {
  useFirstOpen(intro)
  const step = useSetupOpen()
  // The card comes in after the backdrop, by when the agents are known.
  useEffect(() => {
    if (step) preloadAgents()
  }, [step])
  return step ? <Overlay key={step} start={step} /> : null
}

/**
 * How the overlay comes in over the running app, in ms. The background covers the app first, the glow
 * and the blobs follow once it is mostly opaque, and the card comes last, so nothing jumps ahead.
 */
const FADE = { backdrop: 700, glowAt: 350, glow: 1500, stage: 420, blobs: 550, cardAt: 900, card: 520 }
const FADE_REDUCED = { backdrop: 320, glowAt: 0, glow: 320, stage: 320, blobs: 0, cardAt: 120, card: 260 }

function Overlay({ start }: { start: StepId }) {
  const rig = useBlobs()
  const [reduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const root = useRef<HTMLDivElement>(null)
  const [leaving, setLeaving] = useState(false)

  useLayoutEffect(() => {
    if (reduced) return
    let alive = true
    for (const k of KINDS) {
      const p = rig.part(k)
      if (p) anim(p.fall, [{ transform: 'translateY(-200vh)' }], { duration: 0 })
    }
    void Promise.all(KINDS.map((k, i) => drop(rig, k, { delay: FADE.blobs + i * 110, dur: 380, rebound: [14, 20, 16][i], squash: 1.1, alive: () => alive }))).then(
      () => alive && rig.idle(true)
    )
    return () => {
      alive = false
      rig.stop()
    }
  }, [rig, reduced])

  const close = async (): Promise<void> => {
    if (leaving) return
    setLeaving(true)
    rig.lookAt(null)
    await ended(anim(root.current!, [{ opacity: 1 }, { opacity: 0 }], { duration: reduced ? 160 : 240, easing: 'ease-out' }))
    closeSetup()
  }

  // Keys stay in the setup; Escape leaves it (and counts as skipped).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!root.current?.contains(e.target as Node)) {
        e.stopPropagation()
        if (e.key !== 'Escape') e.preventDefault()
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        markSetupDone()
        void close()
      }
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  })

  const t = reduced ? FADE_REDUCED : FADE
  return (
    <div
      ref={root}
      data-arrival="setup"
      onKeyDown={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center overflow-y-auto py-6"
    >
      <div className="drag-region absolute inset-x-0 top-0 h-9" />
      <motion.div
        className="grain absolute inset-0 -z-10 bg-bg"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: t.backdrop / 1000, ease: [0.4, 0, 0.2, 1] }}
      >
        <motion.div
          className="glow-field absolute inset-0"
          style={{ '--glow-shape': '75% 65% at 50% 30%' } as React.CSSProperties}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: t.glow / 1000, delay: t.glowAt / 1000, ease: [0.33, 0, 0.2, 1] }}
        />
      </motion.div>
      <motion.div
        className="mb-4 shrink-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: t.stage / 1000, delay: t.glowAt / 1000, ease: [0.33, 0, 0.2, 1] }}
      >
        <BlobStage rig={rig} size={96} />
      </motion.div>
      <motion.div
        initial={{ opacity: 0, y: reduced ? 0 : 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: t.card / 1000, delay: t.cardAt / 1000, ease: [0.2, 0.7, 0.3, 1] }}
      >
        <Steps look={lookOf(rig)} start={start} finish={() => void close()} />
      </motion.div>
    </div>
  )
}
