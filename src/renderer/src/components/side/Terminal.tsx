// The session's own terminal (Claude Code's TUI) in the side panel, so chat and TUI can sit side by side.
// It is the same xterm the pane shows in its terminal view; the host with the higher priority holds it.
import { useShown } from '@/lib/shown'
import { Maximize2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Session } from '../../../../../shared/protocol'
import { agentOf } from '../../../../../shared/agent-kind.mts'
import { failedExit } from '../../../../../shared/exit.mts'
import { holds, mount } from '@/lib/terms'
import { ExitReport } from '../ExitReport'
import type { SideCtx } from './SidePanel'

function Note({ children }: { children: React.ReactNode }) {
  return <div className="grid h-full place-items-center p-6 text-center text-[12.5px] text-fg-3">{children}</div>
}

export function TerminalTab({ s, ctx }: { s: Session; ctx: SideCtx }) {
  const host = useRef<HTMLDivElement>(null)
  // A popped-out panel its pane keeps hidden lets go of the terminal, so it cannot hold it over a shown one.
  const shown = useShown()
  const show = s.running && !ctx.paneTerminal && shown
  // Popped out, the pane's terminal view may hold the terminal; then this tab says so instead of an empty box.
  const [held, setHeld] = useState(true)
  useEffect(() => {
    if (!show || !host.current) return
    const off = mount(s.id, host.current, 1)
    const check = (): void => setHeld(holds(s.id, host.current))
    const h = (e: Event): void => void ((e as CustomEvent<string>).detail === s.id && check())
    addEventListener('larp:term-place', h)
    check()
    return () => {
      removeEventListener('larp:term-place', h)
      off()
    }
  }, [s.id, show])
  if (!s.running && failedExit(s.exit))
    return (
      <div className="h-full overflow-y-auto p-4">
        <ExitReport exit={s.exit} agent={agentOf(s)} onResume={() => void window.larp.resume(s.id, 120, 34).catch((e: Error) => toast.error('Could not resume', { description: e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '') }))} />
      </div>
    )
  if (!s.running) return <Note>The session has ended. Resume it to see its terminal.</Note>
  if (ctx.paneTerminal) return <Note>The terminal is open in the pane.</Note>
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div ref={host} data-side-term={s.id} className="min-h-0 flex-1 overflow-hidden px-1 pt-1" />
      {!held && (
        <div className="absolute inset-0 bg-surface">
          <Note>The terminal is open in the pane.</Note>
        </div>
      )}
      {ctx.toPaneTerminal && (
        <button
          onClick={ctx.toPaneTerminal}
          className="flex h-7 shrink-0 items-center justify-center gap-1.5 border-t border-line text-[11.5px] text-fg-3 transition-colors hover:text-fg"
        >
          <Maximize2 size={11} />
          Show in place of the chat
        </button>
      )}
    </div>
  )
}
