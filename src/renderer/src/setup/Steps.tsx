// The setup's frame: which step shows, the step rail to jump between them, and the slide from one to the next.
// Used under the intro's blobs on the first start and in the setup overlay later.
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { type Look, LookContext, type Nav } from './parts'
import { AccountsStep, AgentsStep, BoardsStep, DoneStep, ProjectsStep, SessionsStep, SidebarStep } from './step-bodies'
import { markSetupDone, type StepId, STEPS } from './store'

export function Steps({ look, start = 'agents', finish }: { look: Look; start?: StepId; finish: () => void }) {
  const [step, setStep] = useState<StepId>(start)
  const [dir, setDir] = useState(1)
  const at = STEPS.findIndex((s) => s.id === step)
  const first = useRef(true)
  // "Skip setup" sits in the overlay's corner. It is put into the overlay's root: a `fixed` button in here would
  // be placed by the card's moving parent instead of the window.
  const frame = useRef<HTMLDivElement>(null)
  const [corner, setCorner] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => setCorner(frame.current?.closest<HTMLElement>('[data-arrival]') ?? null), [])
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    look.lookAt(null)
    void look.react('nod')
  }, [step, look])
  const go = (id: StepId): void => {
    setDir(STEPS.findIndex((s) => s.id === id) >= at ? 1 : -1)
    setStep(id)
  }
  const done = (): void => {
    markSetupDone()
    // App brings the board into view when one was added.
    dispatchEvent(new Event('wusel:setup-done'))
    finish()
  }
  const nav: Nav = {
    back: at > 0 ? () => go(STEPS[at - 1].id) : undefined,
    next: () => (at < STEPS.length - 1 ? go(STEPS[at + 1].id) : done())
  }
  const Body = { agents: AgentsStep, accounts: AccountsStep, projects: ProjectsStep, boards: BoardsStep, sessions: SessionsStep, sidebar: SidebarStep }[
    step as Exclude<StepId, 'done'>
  ]
  return (
    <LookContext.Provider value={look}>
      {/* A fixed height, so the blobs above stay put while the card grows and shrinks from step to step. */}
      <div ref={frame} data-setup className="no-drag h-[580px] w-[580px] max-w-[calc(100vw-40px)]">
        <div className="mb-3.5 flex items-center justify-center gap-1">
          {STEPS.map((s, i) => {
            const on = s.id === step
            const past = i < at
            return (
              <button
                key={s.id}
                onClick={() => go(s.id)}
                aria-current={on ? 'step' : undefined}
                className={cn(
                  'flex h-7 shrink-0 items-center gap-1.5 rounded-full border pr-3 pl-1.5 text-[11.5px] font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--ring)]',
                  on ? 'border-line-strong bg-surface text-fg shadow-[var(--shadow-card)]' : 'border-transparent text-fg-3 hover:text-fg-2',
                  past && !on && 'text-fg-2'
                )}
              >
                <span
                  className={cn(
                    'grid size-[18px] place-items-center rounded-full text-[10px] tabular-nums transition-colors',
                    on ? 'bg-brand text-white' : past ? 'bg-brand-soft text-brand' : 'bg-fg-3/15 text-fg-3'
                  )}
                >
                  {i + 1}
                </span>
                {s.label}
              </button>
            )
          })}
        </div>
        {/* Out of the step rail: leaving the setup is not one of its steps. */}
        {corner &&
          step !== 'done' &&
          createPortal(
            <button
              onClick={done}
              className="fade-in no-drag absolute top-3 right-4 z-10 h-8 rounded-lg px-3 text-[12px] font-medium whitespace-nowrap text-fg-3 outline-none transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              Skip setup
            </button>,
            corner
          )}
        <div className="setup-card relative overflow-hidden rounded-2xl border border-line-strong bg-surface">
          <AnimatePresence mode="wait" initial={false} custom={dir}>
            <motion.div
              key={step}
              custom={dir}
              initial={{ opacity: 0, x: 18 * dir }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -18 * dir }}
              transition={{ duration: 0.22, ease: [0.2, 0.7, 0.3, 1] }}
              className="p-6"
            >
              {step === 'done' ? <DoneStep nav={nav} finish={done} /> : <Body nav={nav} />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </LookContext.Provider>
  )
}
