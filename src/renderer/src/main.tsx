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
import { firstStart } from './intro/first-start'
import { SetupHost } from './setup/SetupHost'
import { TooltipProvider } from '@/components/ui/tooltip'
import { guardMiddlePaste } from '@/lib/middlepaste.mts'

guardMiddlePaste(window)

/** Motion as Settings → Appearance says: the desktop's setting, always reduced, or always full. */
function Motion({ children }: { children: ReactNode }) {
  const m = usePref('motion')
  useEffect(() => void document.documentElement.classList.toggle('reduce-motion', m === 'reduce'), [m])
  return <MotionConfig reducedMotion={m === 'reduce' ? 'always' : m === 'full' ? 'never' : 'user'}>{children}</MotionConfig>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Motion>
      <TooltipProvider delayDuration={700} skipDelayDuration={150}>
        <App />
        <SetupHost intro={firstStart} />
      </TooltipProvider>
    </Motion>
  </StrictMode>
)
