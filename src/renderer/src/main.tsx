import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'motion/react'
import { type ReactNode, useEffect } from 'react'
import { usePref } from '@/lib/prefs'
import { watchInput } from '@/lib/zen.mts'
import { App } from './App'
import { Arrival, firstStart } from './intro/Arrival'
import { lookOf } from './setup/parts'
import { SetupHost } from './setup/SetupHost'
import { Steps } from './setup/Steps'
import { TooltipProvider } from '@/components/ui/tooltip'
import { guardMiddlePaste } from '@/lib/middlepaste.mts'
import { renameBoards } from '@/lib/quest-rename.mts'
import { renameKeys } from '@/lib/larp-rename.mts'

guardMiddlePaste(window)

// Keys from the app's old names (wusel until 09.12.2026, agentdash before): drafts, quotes, the intro's and the
// setup's marks. Before the QUEST rename below, which reads its mark under the new name.
try {
  renameKeys(localStorage)
} catch {
  /* storage off */
}

// Board entries and tabs from when QUEST was called schnipsel.
try {
  renameBoards(localStorage)
} catch {
  /* storage off */
}

/** Motion as Settings → Appearance says: the desktop's setting, always reduced, or always full. */
function Motion({ children }: { children: ReactNode }) {
  const m = usePref('motion')
  useEffect(() => void document.documentElement.classList.toggle('reduce-motion', m === 'reduce'), [m])
  return <MotionConfig reducedMotion={m === 'reduce' ? 'always' : m === 'full' ? 'never' : 'user'}>{children}</MotionConfig>
}

/** Zen mode on <html data-zen>, where styles.css takes it from. */
function Zen() {
  const on = usePref('zen')
  useEffect(() => {
    if (on) document.documentElement.dataset.zen = ''
    else delete document.documentElement.dataset.zen
  }, [on])
  return null
}
watchInput(window)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Motion>
      <Zen />
      <TooltipProvider delayDuration={700} skipDelayDuration={150}>
        <App />
        <Arrival setup={({ hat, done }) => <Steps look={lookOf(hat)} finish={done} />} />
        <SetupHost intro={firstStart} />
      </TooltipProvider>
    </Motion>
  </StrictMode>
)
