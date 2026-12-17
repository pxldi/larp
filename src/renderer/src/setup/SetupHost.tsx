import { useEffect, useRef, useState } from 'react'
import { BrandIcon, Wordmark } from '@/components/Brand'
import { TAGLINE } from '../../../../shared/brand.mts'
import { INTRO_KEY } from '../intro/plan.mts'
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
      if (alive && !setupDone()) openSetup()
    }
    void check()
    return () => {
      alive = false
    }
  }, [intro])
}

export function SetupHost({ intro }: { intro: boolean }) {
  useFirstOpen(intro)
  const [welcome, setWelcome] = useState(intro)
  const step = useSetupOpen()
  useEffect(() => {
    if (step) preloadAgents()
  }, [step])
  if (!welcome && !step) return null
  const close = (): void => {
    if (welcome) {
      try {
        localStorage.setItem(INTRO_KEY, 'done')
      } catch {
        // Storage can be disabled.
      }
      setWelcome(false)
    }
    closeSetup()
  }
  return <Overlay start={step} finish={close} />
}

function Overlay({ start, finish }: { start: StepId | null; finish: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!root.current?.contains(e.target as Node)) {
        e.stopPropagation()
        e.preventDefault()
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        markSetupDone()
        finish()
      }
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [finish])

  return (
    <div
      ref={root}
      data-arrival={start ? 'setup' : 'intro'}
      onKeyDown={(e) => e.stopPropagation()}
      className="drag-region fixed inset-0 z-[60] flex flex-col items-center overflow-y-auto bg-bg px-5 py-12"
    >
      <div className="no-drag my-auto flex flex-col items-center">
        <div className={start ? 'mb-7 flex items-center gap-2' : 'flex flex-col items-center gap-6'}>
          <BrandIcon size={start ? 28 : 76} />
          <Wordmark caps={start ? 15 : 34} />
        </div>
        {start ? (
          <Steps key={start} start={start} finish={finish} />
        ) : (
          <>
            <p className="mt-3 text-[15px] text-fg-2">{TAGLINE}</p>
            <button autoFocus onClick={() => openSetup()} className="mt-10 h-10 rounded-xl bg-fg px-7 text-sm font-medium text-bg hover:opacity-90">
              Get started
            </button>
          </>
        )}
      </div>
    </div>
  )
}
