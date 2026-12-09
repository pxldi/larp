import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'motion/react'
import { type ReactNode, useEffect } from 'react'
import { usePref } from '@/lib/prefs'
import { App } from './App'
import { Arrival, firstStart } from './intro/Arrival'
import { lookOf } from './setup/parts'
import { SetupHost } from './setup/SetupHost'
import { Steps } from './setup/Steps'
import { TooltipProvider } from '@/components/ui/tooltip'
import { guardMiddlePaste } from '@/lib/middlepaste.mts'
import { renameBoards } from '@/lib/quest-rename.mts'

guardMiddlePaste(window)

// Drafts from when wusel was called agentdash.
try {
  for (const k of Object.keys(localStorage))
    if (k.startsWith('agentdash.')) {
      const n = `wusel.${k.slice('agentdash.'.length)}`
      if (localStorage.getItem(n) == null) localStorage.setItem(n, localStorage.getItem(k)!)
      localStorage.removeItem(k)
    }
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Motion>
      <TooltipProvider delayDuration={350} skipDelayDuration={150}>
        <App />
        <Arrival setup={({ blobs, done }) => <Steps look={lookOf(blobs)} finish={done} />} />
        <SetupHost intro={firstStart} />
      </TooltipProvider>
    </Motion>
  </StrictMode>
)
