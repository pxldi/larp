// What Claude Code's auto mode blocked, in the chat and the session list. Claude Code shows it in its terminal only
// ("Blocked by auto mode · /permissions to review"); without these the chat said "1 failed" and the session sat
// at "your turn" with no reason. See shared/blocked.mts for the record shapes.
import { Hint } from '@/components/ui/tooltip'
import { ShieldAlert, CornerDownLeft } from 'lucide-react'
import { blockedLabel, type Blocked } from '../../../../shared/blocked.mts'
import type { CallData } from '../../../../shared/chat.mts'
import { toolPhrase } from '../../../../shared/tool-phrases.mts'

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** The call as one line: a command as it would run, anything else as its tool phrase and summary. */
function what(c: CallData): { mono: boolean; text: string } {
  const cmd = str(c.args.command)
  return cmd ? { mono: true, text: cmd } : { mono: false, text: `${toolPhrase(c.tool, c.args, false)} ${c.summary}`.trim() }
}

/** One call auto mode blocked: its own line, with the category Claude Code named and what the call wanted to run. */
export function BlockedCall({ c, fresh }: { c: CallData; fresh: boolean }) {
  const w = what(c)
  return (
    <div
      data-blocked-call
      className={['rounded-lg border border-[var(--warn)]/40 bg-[var(--warn)]/[0.06] px-3 py-1.5', fresh ? 'chat-in' : ''].join(' ')}
    >
      <div className="flex min-w-0 items-center gap-2 text-[12px]">
        <ShieldAlert size={13} className="shrink-0 text-[var(--warn-text)]" />
        <span className="shrink-0 font-medium text-[var(--warn-text)]">Blocked by auto mode</span>
        <span className="min-w-0 truncate text-fg-2">· {c.result?.blocked}</span>
      </div>
      <div className={['mt-0.5 ml-[21px] truncate text-fg-2', w.mono ? 'font-mono text-[11.5px]' : 'text-[12px]'].join(' ')} title={w.text}>
        {w.mono && <span className="text-fg-3">$ </span>}
        {w.text.split('\n')[0]}
      </div>
    </div>
  )
}

export interface BlockActions {
  /** Types the reply that has Claude go on without the blocked action. */
  carryOn: () => void
}

/**
 * The end of a turn in which auto mode blocked calls, as Claude Code's own line after the turn. Its button is only
 * on the newest one while the session waits for me, and approves nothing by itself.
 */
export function BlocksNotice({ calls, actions, fresh }: { calls: CallData[]; actions: BlockActions | null; fresh: boolean }) {
  const cats = [...new Set(calls.map((c) => c.result?.blocked).filter(Boolean))]
  const n = calls.length
  return (
    <div data-blocks-notice className={['rounded-xl border border-line bg-surface px-3.5 py-2.5', fresh ? 'chat-in' : ''].join(' ')}>
      <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
        <ShieldAlert size={14} className="shrink-0 text-[var(--warn-text)]" />
        <span className="font-medium text-fg">
          Auto mode blocked {n === 1 ? 'a call' : `${n} calls`}: {cats.join(', ')}
        </span>
      </div>
      <p className="mt-1 ml-[22px] text-[12px] leading-[1.5] text-fg-3">
        {n === 1 ? 'It did not run.' : 'They did not run.'} To allow {n === 1 ? 'it' : 'them'}, say so in a message or add a rule in Claude Code's settings.
      </p>
      {actions && (
        <div className="mt-2 ml-[22px] flex flex-wrap items-center gap-1.5">
          <Hint label="Types a reply: do the rest without it and say what did not run">
            <button
              onClick={actions.carryOn}
              className="flex h-6 items-center gap-1 rounded-md border border-line px-2 text-[11.5px] text-fg-2 hover:bg-surface-2 disabled:opacity-50"
            >
              <CornerDownLeft size={11} /> Continue without it
            </button>
          </Hint>
        </div>
      )}
    </div>
  )
}

/** The session list's mark for a turn that ended with a block. */
export function BlockedMark({ blocked }: { blocked: Blocked }) {
  const label = `Auto mode ${blockedLabel(blocked)}: ${blocked.command}`
  return (
    <Hint label={label}>
      <span data-blocked-mark role="img" aria-label={label} className="flex items-center text-[var(--warn-text)]">
        <ShieldAlert size={11} />
      </span>
    </Hint>
  )
}
