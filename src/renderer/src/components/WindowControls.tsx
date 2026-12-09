import { Hint } from '@/components/ui/tooltip'
import { Copy, Minus, Square, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { WindowState } from '../../../../shared/app'

const BUTTON = 'grid size-6 place-items-center rounded-md text-fg-3 transition-colors'

/** Minimize, maximize and close for the frameless window, in the title bar's right corner. */
export function WindowControls() {
  const [state, setState] = useState<WindowState>({ maximized: false, fullscreen: false })
  useEffect(() => {
    let alive = true
    void window.wusel.windowState().then((s) => alive && setState(s))
    const off = window.wusel.onWindowState(setState)
    return () => {
      alive = false
      off()
    }
  }, [])
  const filled = state.maximized || state.fullscreen
  const maxLabel = state.fullscreen ? 'Leave full screen' : state.maximized ? 'Restore' : 'Maximize'
  return (
    <div data-window-controls className="flex items-center gap-0.5">
      <Hint label="Minimize" side="bottom">
        <button aria-label="Minimize" onClick={() => window.wusel.minimize()} className={`${BUTTON} hover:bg-surface-2 hover:text-fg`}>
          <Minus size={14} />
        </button>
      </Hint>
      <Hint label={maxLabel} side="bottom">
        <button aria-label={maxLabel} onClick={() => window.wusel.toggleMaximize()} className={`${BUTTON} hover:bg-surface-2 hover:text-fg`}>
          {filled ? <Copy size={11} className="-scale-x-100" /> : <Square size={11} />}
        </button>
      </Hint>
      <Hint label="Close" side="bottom">
        <button aria-label="Close" onClick={() => window.wusel.closeWindow()} className={`${BUTTON} hover:bg-[var(--bad)] hover:text-white`}>
          <X size={14} />
        </button>
      </Hint>
    </div>
  )
}
