// What Claude Code's auto mode blocked, in the chat and the session list. Claude Code shows it in its terminal only
// ("Blocked by auto mode · /permissions to review"); without these the chat said "1 failed" and the session sat
// at "your turn" with no reason. See shared/blocked.mts for the record shapes.
import { Hint } from '@/components/ui/tooltip'
import { usePref } from '@/lib/prefs'
import { ShieldAlert, SquareTerminal, CornerDownLeft } from 'lucide-react'
import { useState } from 'react'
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
      data-zen-card
      className={['rounded-lg border border-[var(--warn)]/40 bg-[var(--warn)]/[0.06] px-3 py-1.5', fresh ? 'chat-in' : ''].join(' ')}
    >
      <div className="flex min-w-0 items-center gap-2 text-[12px]">
        <ShieldAlert size={13} className="shrink-0 text-[var(--warn-text)]" data-zen-grey />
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
  /**
   * Opens Claude Code's /permissions on its "Recently blocked" tab and shows the terminal. `empty`: the tab listed
   * nothing (the CLI was restarted since the block), `busy`: a prompt or a turn was under way.
   */
  review: () => Promise<'open' | 'empty' | 'busy'>
  /** Types the reply that has Claude go on without the blocked action. */
  carryOn: () => void
}

/**
 * The end of a turn in which auto mode blocked calls, as Claude Code's own line after the turn. Its buttons are only
 * on the newest one while the session waits for me: neither approves anything by itself.
 */
export function BlocksNotice({ calls, actions, fresh }: { calls: CallData[]; actions: BlockActions | null; fresh: boolean }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<'empty' | 'busy' | null>(null)
  const cats = [...new Set(calls.map((c) => c.result?.blocked).filter(Boolean))]
  const n = calls.length
  const review = async (): Promise<void> => {
    setBusy(true)
    setFailed(null)
    const r = await actions!.review().catch(() => 'busy' as const)
    setBusy(false)
    setFailed(r === 'open' ? null : r)
  }
  return (
    <div data-blocks-notice data-zen-card className={['rounded-xl border border-line bg-surface px-3.5 py-2.5', fresh ? 'chat-in' : ''].join(' ')}>
      <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
        <ShieldAlert size={14} className="shrink-0 text-[var(--warn-text)]" data-zen-grey />
        <span className="font-medium text-fg">
          Auto mode blocked {n === 1 ? 'a call' : `${n} calls`}: {cats.join(', ')}
        </span>
      </div>
      <p className="mt-1 ml-[22px] text-[12px] leading-[1.5] text-fg-3">
        {n === 1 ? 'It did not run.' : 'They did not run.'} Claude Code lists {n === 1 ? 'it' : 'them'} under /permissions → Recently blocked until the CLI restarts.
      </p>
      {actions && (
        <div className="mt-2 ml-[22px] flex flex-wrap items-center gap-1.5">
          <button
            disabled={busy}
            onClick={() => void review()}
            className="flex h-6 items-center gap-1 rounded-md bg-fg px-2 text-[11.5px] font-medium text-[var(--bg)] hover:opacity-90 disabled:opacity-50"
          >
            <SquareTerminal size={11} /> Review in terminal
          </button>
          <Hint label="Types a reply: do the rest without it and say what did not run">
            <button
              disabled={busy}
              onClick={actions.carryOn}
              className="flex h-6 items-center gap-1 rounded-md border border-line px-2 text-[11.5px] text-fg-2 hover:bg-surface-2 disabled:opacity-50"
            >
              <CornerDownLeft size={11} /> Continue without it
            </button>
          </Hint>
          {failed && (
            <span data-review-failed={failed} className="text-[11.5px] text-fg-3">
              {failed === 'empty'
                ? 'Claude Code lists no recent blocks: it was restarted since. Continue without it, or tell it what to do.'
                : 'Could not open it now: a prompt or a turn is under way.'}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

/** The session list's mark for a turn that ended with a block. */
export function BlockedMark({ blocked }: { blocked: Blocked }) {
  const zen = usePref('zen')
  const label = `Auto mode ${blockedLabel(blocked)}: ${blocked.command}`
  return (
    <Hint label={label}>
      <span data-blocked-mark role="img" aria-label={label} className={['flex items-center', zen ? 'text-fg-3' : 'text-[var(--warn-text)]'].join(' ')}>
        <ShieldAlert size={11} />
      </span>
    </Hint>
  )
}
