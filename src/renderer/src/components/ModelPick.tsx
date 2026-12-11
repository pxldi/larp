// Auto model choice on a session (shared/model-choice.mts): the "Auto" mark beside the model menu under the chat box,
// whose hover says what was picked and why, and the escalation card over the composer: a stronger model proposed
// (Switch, Not now), waiting for the turn to end, or done by the manager's Auto level (Undo).
import { ArrowUpRight, Check, Gauge, Sparkles, Undo2, X } from 'lucide-react'
import { useState } from 'react'
import type { Session } from '../../../../shared/protocol'
import { choiceText, TIER_NAMES } from '../../../../shared/model-choice.mts'
import { Hint } from '@/components/ui/tooltip'
import { Reveal } from './Reveal'

const errText = (e: Error): string => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** The hover text: the pick, its reason, and an escalation that followed. */
export function pickText(s: Pick<Session, 'pick' | 'escalation'>): string | null {
  const p = s.pick
  if (!p) return null
  const why = p.by === 'fallback' ? p.reason : `${p.reason} (${p.label})`
  const head = `Auto picked ${choiceText(p)} · ${TIER_NAMES[p.tier].toLowerCase()} tier: ${why}${p.note ? `. ${p.note}` : ''}`
  const e = s.escalation
  if (e?.state === 'done') return `${head}. Then switched to ${choiceText(e)}${e.by === 'auto' ? ' by Auto' : ''}: ${e.why}`
  if (e?.state === 'undone') return `${head}. A switch to ${choiceText(e)} was taken back.`
  return head
}

/** "Auto" beside the model menu, for a session LARP picked the model for. */
export function PickBadge({ s }: { s: Session }) {
  const text = pickText(s)
  if (!text) return null
  return (
    <Hint label={text} side="top" align="start">
      <span data-pick-badge={s.pick!.tier} tabIndex={0} className="flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-fg-3 outline-none hover:bg-surface-2 hover:text-fg-2">
        <Sparkles size={11} className="text-brand" data-zen-grey />
        Auto
      </span>
    </Hint>
  )
}

/** The escalation card: proposed (Switch / Not now), or just done by Auto (Undo). */
export function EscalationBar({ s }: { s: Session }) {
  const e = s.escalation
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // A done one shows until closed here; the hover on "Auto" keeps it after.
  const [closed, setClosed] = useState<string | null>(null)
  const show = !!e && !s.archived && (e.state === 'proposed' || (e.state === 'done' && (e.by === 'auto' || !!e.queued) && !e.from_session && closed !== e.at))
  const run = (action: 'apply' | 'dismiss' | 'undo'): void => {
    setErr(null)
    setBusy(true)
    window.larp
      .escalate(s.id, action)
      .catch((x: Error) => setErr(errText(x)))
      .finally(() => setBusy(false))
  }
  const fresh = e?.how === 'fresh'
  const line = !e
    ? null
    : e.state === 'proposed'
      ? `Stronger model? ${fresh ? 'A fresh session on' : 'Switch to'} ${choiceText(e)} (${TIER_NAMES[e.to].toLowerCase()}): ${e.why}`
      : e.queued
        ? `Switches to ${choiceText(e)} when this turn ends: ${e.why}`
        : `Auto switched to ${choiceText(e)}${fresh ? ' in a fresh session' : ''}: ${e.why}`
  return (
    <Reveal show={show}>
      {e && (
        <div data-escalation={e.state} className="mb-1.5">
          <div className="flex min-w-0 items-center gap-2 rounded-xl border border-brand/40 bg-brand/[0.06] px-3 py-1.5 text-[12px]">
            <Gauge size={12} className="shrink-0 text-brand" data-zen-grey />
            <Hint label={line} cut>
              <span className="min-w-0 flex-1 truncate text-fg-2">
                {e.state === 'proposed' ? (
                  <>
                    <span className="font-medium text-fg">Stronger model?</span> {fresh ? 'A fresh session on ' : 'Switch to '}
                    <span className="font-medium text-fg">{choiceText(e)}</span> ({TIER_NAMES[e.to].toLowerCase()}): {e.why}
                  </>
                ) : e.queued ? (
                  <>
                    <span className="font-medium text-fg">Switches to {choiceText(e)}</span> when this turn ends: {e.why}
                  </>
                ) : (
                  <>
                    <span className="font-medium text-fg">Auto switched to {choiceText(e)}</span>
                    {fresh ? ' in a fresh session' : ''}: {e.why}
                  </>
                )}
              </span>
            </Hint>
            <span className="ml-auto flex shrink-0 items-center gap-1">
              {e.state === 'proposed' ? (
                <>
                  <button
                    disabled={busy}
                    onClick={() => run('apply')}
                    className="flex h-6 items-center gap-1 rounded-md bg-fg px-2 text-[11.5px] font-medium text-[var(--bg)] hover:opacity-90 disabled:opacity-50"
                  >
                    {fresh ? <ArrowUpRight size={11} /> : <Check size={11} />} {fresh ? 'Hand over' : 'Switch'}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => run('dismiss')}
                    className="flex h-6 items-center rounded-md border border-line px-2 text-[11.5px] text-fg-2 hover:bg-surface-2 disabled:opacity-50"
                  >
                    Not now
                  </button>
                </>
              ) : (
                <>
                  <button
                    disabled={busy}
                    onClick={() => run('undo')}
                    className="flex h-6 items-center gap-1 rounded-md border border-line px-2 text-[11.5px] text-fg-2 hover:bg-surface-2 disabled:opacity-50"
                  >
                    <Undo2 size={11} /> Undo
                  </button>
                  <button aria-label="Close" onClick={() => setClosed(e.at)} className="grid size-6 place-items-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg-2">
                    <X size={12} />
                  </button>
                </>
              )}
            </span>
          </div>
          {err && <p className="px-1 pt-1 text-[11.5px] text-[var(--bad-text)]">{err}</p>}
        </div>
      )}
    </Reveal>
  )
}
