// What a session's CLI showed when it exited on its own: the exit code and its last terminal lines, so a
// failed start says why instead of leaving an empty chat and terminal.
import { Play } from 'lucide-react'
import type { AgentKind } from '../../../../shared/agent-kind.mts'
import { exitHeadline } from '../../../../shared/exit.mts'
import type { ExitInfo } from '../../../../shared/protocol'

export function ExitReport({ exit, agent, onResume }: { exit: ExitInfo; agent: AgentKind; onResume?: () => void }) {
  return (
    <div data-exit-report className="w-full max-w-[760px] text-left">
      <div className="mb-1.5 text-[12.5px] font-medium text-[var(--bad-text)]">
        {exitHeadline(exit, agent)}
        {exit.lines.length ? ' Its terminal showed:' : ' Its terminal showed nothing.'}
      </div>
      {exit.lines.length > 0 && (
        <pre className="max-h-[360px] overflow-auto rounded-lg border border-line bg-surface px-3 py-2 font-mono text-[11.5px] leading-[1.45] whitespace-pre-wrap text-fg-2">
          {exit.lines.join('\n')}
        </pre>
      )}
      {onResume && (
        <button onClick={onResume} className="mt-2 flex items-center gap-1.5 text-[12px] text-fg-3 hover:text-fg">
          <Play size={12} /> Resume
        </button>
      )}
    </div>
  )
}
