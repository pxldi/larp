// The sidebar shows the fullest limit per account. Focus or hover a row to see every limit and reset time.
import { Tooltip, TooltipTrigger } from '@/components/ui/tooltip'
import { level, type Level, resetText, rowState, tightest, until } from '@/lib/usage.mts'
import { Tooltip as TooltipPrimitive } from 'radix-ui'
import { useEffect, useState } from 'react'
import type { AccountUsage, UsageWindow } from '../../../../shared/accounts.mts'
import { PICK_STALE_MS } from '../../../../shared/usage-routing.mts'

const BAR: Record<Level, string> = { ok: 'var(--accent)', warn: 'var(--warn)', bad: 'var(--bad)' }
/** The same steps for the percentage as text, darker in light mode. */
const TEXT: Record<Level, string> = { ok: 'var(--text-2)', warn: 'var(--warn-text)', bad: 'var(--bad-text)' }

const time = (iso: string): string => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const pctText = (p: number): string => `${Math.round(p)}%`

function Bar({ pct, className }: { pct: number; className?: string }) {
  return (
    <div className={['overflow-hidden rounded-full bg-[var(--border)]', className ?? 'h-[3px]'].join(' ')}>
      <div
        data-usage-bar=""
        className="h-full rounded-full"
        style={{ width: `${Math.min(100, pct)}%`, background: BAR[level(pct)] }}
      />
    </div>
  )
}

function WindowLine({ w, now }: { w: UsageWindow; now: number }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-[11.5px]">
        <span className="truncate font-medium text-fg-2">{w.label}</span>
        <span className="shrink-0 font-medium tabular-nums" style={{ color: TEXT[level(w.pct)] }}>
          {pctText(w.pct)}
        </span>
      </div>
      <Bar pct={w.pct} className="h-1" />
      {w.resetsAt && <p className="mt-1 text-[10.5px] text-fg-3 tabular-nums">{resetText(w.resetsAt, now)}</p>}
    </div>
  )
}

/** Every limit of one account with its reset, and the problem and what to do about it when there is one. */
function Details({ u, now }: { u: AccountUsage; now: number }) {
  const state = rowState(u)
  const stale = u.updatedAt && now - Date.parse(u.updatedAt) > PICK_STALE_MS
  return (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="truncate text-[12px] font-semibold text-fg">{u.account.name}</span>
        {u.updatedAt && <span className="shrink-0 text-[10.5px] text-fg-3 tabular-nums">{stale ? 'Last read' : 'Updated'} {time(u.updatedAt)}</span>}
      </div>
      {(u.problem || state === 'loading' || state === 'empty') && (
        <div className="space-y-1 text-[11.5px] leading-[1.45]">
          <p className="font-medium text-fg-2">{u.problem ?? (state === 'loading' ? 'Asking for the numbers …' : 'This plan reports no limits.')}</p>
          {u.hint && <p className="text-fg-3 [overflow-wrap:anywhere]">{u.hint}</p>}
        </div>
      )}
      {u.windows.map((w) => (
        <WindowLine key={w.label} w={w} now={now} />
      ))}
    </div>
  )
}

/** The popover around a row: the app's popover look, opened by hover and by keyboard focus like a tooltip. */
function UsagePop({ u, now, children }: { u: AccountUsage; now: number; children: React.ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side="right"
          align="end"
          sideOffset={10}
          collisionPadding={8}
          data-usage-pop=""
          className="ad-pop z-[100] w-[248px] p-3 outline-none"
        >
          <Details u={u} now={now} />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </Tooltip>
  )
}

function label(u: AccountUsage, w: UsageWindow | null, now: number): string {
  const reading = w ? [w.label, `${pctText(w.pct)} used`, resetText(w.resetsAt, now)].filter(Boolean).join(', ') : u.problem ?? (rowState(u) === 'loading' ? 'Loading' : 'No limits')
  return `${u.account.name} plan usage: ${reading}`
}

export function UsageMeter({ rail }: { rail: boolean }) {
  const [list, setList] = useState<AccountUsage[]>([])
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    let current = true
    let received = false
    const off = window.larp.onUsage((l) => {
      received = true
      setList(l)
    })
    void window.larp.usage().then((l) => {
      if (current && !received) setList(l)
    }).catch(() => {})
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => {
      current = false
      off()
      clearInterval(timer)
    }
  }, [])

  if (!list.length) return null
  return (
    <div className={rail ? 'flex flex-col items-center gap-1.5 py-2' : 'space-y-px border-t border-line/70 px-1.5 pt-2 pb-1.5'}>
      {!rail && <div className="px-[7px] pb-1 text-[12px] font-medium text-fg-3">Usage</div>}
      {list.map((u) => {
        const w = tightest(u.windows)
        const state = rowState(u)
        const resetPassed = w?.resetsAt && Date.parse(w.resetsAt) <= now
        const title = label(u, w, now)
        return (
          <UsagePop key={u.account.id} u={u} now={now}>
            {rail ? (
              <div tabIndex={0} aria-label={title} className="flex rounded-md p-1">
                {w ? (
                  <span className="flex h-8 w-1.5 flex-col justify-end overflow-hidden rounded-full bg-[var(--border)]">
                    <span data-usage-bar="" className="block w-full rounded-full" style={{ height: `${Math.min(100, w.pct)}%`, background: BAR[level(w.pct)] }} />
                  </span>
                ) : (
                  <span className="h-8 w-1.5 rounded-full border border-dashed border-[var(--border-strong)]" />
                )}
              </div>
            ) : (
              <div
                tabIndex={0}
                aria-label={title}
                data-usage-row={u.account.id}
                className="cursor-default rounded-md px-[7px] py-[5px] hover:bg-surface-2/60 focus-visible:bg-surface-2/60"
              >
                <div className="flex items-baseline justify-between gap-2 text-[11.5px] leading-[15px]">
                  <span className="min-w-0 truncate font-medium text-fg-2">{u.account.name}</span>
                  {w ? (
                    <span className="shrink-0 text-fg-3 tabular-nums">
                      <span className="font-medium" style={{ color: TEXT[level(w.pct)] }}>{pctText(w.pct)}</span>
                      {w.resetsAt && <> · {resetPassed ? 'Reset passed' : until(w.resetsAt, now)}</>}
                    </span>
                  ) : (
                    <span className="min-w-0 truncate text-fg-3">{u.problem ?? (state === 'loading' ? 'Loading' : 'No limits')}</span>
                  )}
                </div>
                {w && <Bar pct={w.pct} className="mt-1 h-[3px]" />}
              </div>
            )}
          </UsagePop>
        )
      })}
    </div>
  )
}
