// Plan usage at the bottom of the sidebar: one row per account with the limit that is closest to running out.
// Hovering or focusing a row opens a popover with all of that account's limits (session, week, model-scoped
// weeks), when they reset and when they run out at the current pace. A row whose limit runs out before its reset
// at this pace carries a small clock mark.
import { Tooltip, TooltipTrigger } from '@/components/ui/tooltip'
import { level, type Level, resetText, rowState, tightest, until } from '@/lib/usage.mts'
import { Tooltip as TooltipPrimitive } from 'radix-ui'
import { usePref } from '@/lib/prefs'
import { ClockAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AccountUsage, UsageWindow } from '../../../../shared/accounts.mts'
import { forecastText, runsOut, runsOutText } from '../../../../shared/usage-forecast.mts'

const BAR: Record<Level, string> = { ok: 'var(--ok)', warn: 'var(--warn)', bad: 'var(--bad)' }
/** The same steps for the percentage as text, darker in light mode. */
const TEXT: Record<Level, string> = { ok: 'var(--ok-text)', warn: 'var(--warn-text)', bad: 'var(--bad-text)' }

const time = (iso: string): string => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const pctText = (p: number): string => `${Math.round(p)}%`

function Bar({ pct, className }: { pct: number; className?: string }) {
  return (
    <div className={['overflow-hidden rounded-full bg-[var(--border)]', className ?? 'h-[3px]'].join(' ')}>
      <div
        data-usage-bar=""
        className="h-full rounded-full transition-[width]"
        style={{ width: `${Math.min(100, pct)}%`, background: BAR[level(pct)] }}
      />
    </div>
  )
}

function WindowLine({ w, now }: { w: UsageWindow; now: number }) {
  const zen = usePref('zen')
  const pace = forecastText(w.forecast, now)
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
      {pace && (
        <p
          data-usage-forecast={w.forecast?.k}
          className={['text-[10.5px] tabular-nums', w.resetsAt ? 'mt-0.5' : 'mt-1', w.forecast?.k === 'out' && !zen ? 'text-[var(--warn-text)]' : 'text-fg-3'].join(' ')}
        >
          {pace}
        </p>
      )}
    </div>
  )
}

/** Every limit of one account with its reset, and the problem and what to do about it when there is one. */
function Details({ u, now }: { u: AccountUsage; now: number }) {
  const state = rowState(u)
  return (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="truncate text-[12px] font-semibold text-fg">{u.account.name}</span>
        {u.updatedAt && <span className="shrink-0 text-[10.5px] text-fg-3 tabular-nums">Updated {time(u.updatedAt)}</span>}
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
          className="ad-pop z-[100] w-[248px] origin-(--radix-tooltip-content-transform-origin) p-3 outline-none animate-in fade-in-0 zoom-in-95"
        >
          <Details u={u} now={now} />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </Tooltip>
  )
}

/** Right of the name: "63% · 2 h 36 min", the problem, or a placeholder of the same height while loading. The
 *  text fades in where the placeholder was (`fade`, off in zen). */
function Summary({ u, now, fade }: { u: AccountUsage; now: number; fade: string }) {
  const zen = usePref('zen')
  const state = rowState(u)
  if (state === 'loading') return <span className="skeleton block h-[11px] w-16 self-center rounded" />
  if (state !== 'numbers') return <span className={['min-w-0 truncate text-fg-3', fade].join(' ')}>{u.problem ?? 'No limits'}</span>
  const w = tightest(u.windows)!
  const out = runsOut(u)
  return (
    <span className={['min-w-0 truncate text-fg-3 tabular-nums', fade].join(' ')}>
      {out && (
        <span data-usage-mark="" className={['mr-1 inline-flex align-[-1px]', zen ? 'text-fg-3' : 'text-[var(--warn-text)]'].join(' ')}>
          <ClockAlert size={11} aria-hidden />
        </span>
      )}
      <span className="font-medium" style={{ color: TEXT[level(w.pct)] }}>
        {pctText(w.pct)}
      </span>
      {w.resetsAt && <> · {until(w.resetsAt, now)}</>}
    </span>
  )
}

function label(u: AccountUsage, now: number): string {
  const w = tightest(u.windows)
  if (!w) return `${u.account.name} plan usage: ${u.problem ?? 'loading'}`
  const out = runsOut(u)
  return `${u.account.name} plan usage: ${w.label} ${pctText(w.pct)}${w.resetsAt ? `, resets in ${until(w.resetsAt, now)}` : ''}${out ? `; runs out at this pace: ${runsOutText(out, now)}` : ''}`
}

/** How many meters the sidebar showed last, so the next start keeps their room free until the first answer. */
const ROWS_KEY = 'usage-rows'
const rememberedRows = (): number => {
  try {
    return Math.min(8, Math.max(0, Number(localStorage.getItem(ROWS_KEY)) || 0))
  } catch {
    return 0
  }
}
/** How long an empty first answer may stand for "not yet" (main has no accounts yet) before the room goes. */
const WAIT_MS = 10_000

export function UsageMeter({ rail }: { rail: boolean }) {
  // null until the first answer: until then the remembered number of rows stands in as placeholders.
  const [list, setList] = useState<AccountUsage[] | null>(null)
  const [reserved] = useState(rememberedRows)
  const [now, setNow] = useState(Date.now())
  const zen = usePref('zen')
  useEffect(() => {
    let got = false
    const take = (l: AccountUsage[]): void => {
      got = true
      setList(l)
      try {
        localStorage.setItem(ROWS_KEY, String(l.length))
      } catch {
        /* storage off */
      }
    }
    // An empty first answer while rows were there last time: main has not read the accounts yet, the event follows.
    void window.larp.usage().then((l) => (l.length || !reserved ? take(l) : undefined))
    const off = window.larp.onUsage(take)
    const give = setTimeout(() => got || take([]), WAIT_MS)
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => {
      off()
      clearTimeout(give)
      clearInterval(t)
    }
  }, [reserved])
  // Numbers fade in where their placeholder was; in zen they are just there (they arrive on their own).
  const fade = zen ? '' : 'fade-in'
  if (!list) {
    if (!reserved) return null
    const slots = Array.from({ length: reserved }, (_, i) => i)
    return rail ? (
      <div aria-hidden className="flex flex-col items-center gap-1.5 py-2">
        {slots.map((i) => (
          <div key={i} className="flex rounded-md p-1">
            <span className="skeleton block h-8 w-1.5 rounded-full" />
          </div>
        ))}
      </div>
    ) : (
      <div aria-hidden className="space-y-px border-t border-line/70 px-1.5 pt-2 pb-1.5">
        {slots.map((i) => (
          <div key={i} className="rounded-lg px-[7px] py-[5px]">
            <div className="mb-[5px] flex h-[15px] items-center justify-between gap-2">
              <span className="skeleton block h-[11px] w-14 rounded" />
              <span className="skeleton block h-[11px] w-16 rounded" />
            </div>
            <div className="skeleton h-[3px] rounded-full" />
          </div>
        ))}
      </div>
    )
  }
  if (!list.length) return null
  if (rail)
    return (
      <div className="flex flex-col items-center gap-1.5 py-2">
        {list.map((u) => {
          const w = tightest(u.windows)
          return (
            <UsagePop key={u.account.id} u={u} now={now}>
              <div tabIndex={0} aria-label={label(u, now)} className="relative flex rounded-md p-1">
                {rowState(u) === 'loading' ? (
                  <span className="skeleton block h-8 w-1.5 rounded-full" />
                ) : w ? (
                  <span className={['flex h-8 w-1.5 flex-col justify-end overflow-hidden rounded-full bg-[var(--border)]', fade].join(' ')}>
                    <span
                      data-usage-bar=""
                      className="block w-full rounded-full transition-[height,background-color]"
                      style={{ height: `${Math.min(100, w.pct)}%`, background: BAR[level(w.pct)] }}
                    />
                  </span>
                ) : (
                  <span className={['h-8 w-1.5 rounded-full border border-dashed border-[var(--border-strong)]', fade].join(' ')} />
                )}
                {runsOut(u) && <span data-usage-mark="" aria-hidden className={['absolute top-0.5 -right-0.5 size-1 rounded-full', zen ? 'bg-fg-3' : 'bg-[var(--warn-text)]'].join(' ')} />}
              </div>
            </UsagePop>
          )
        })}
      </div>
    )
  return (
    <div className="space-y-px border-t border-line/70 px-1.5 pt-2 pb-1.5">
      {list.map((u) => (
        <UsagePop key={u.account.id} u={u} now={now}>
          <div
            tabIndex={0}
            aria-label={label(u, now)}
            data-usage-row={u.account.id}
            className="cursor-default rounded-lg px-[7px] py-[5px] transition-colors hover:bg-surface-2/60 data-[state=delayed-open]:bg-surface-2/60 data-[state=instant-open]:bg-surface-2/60"
          >
            <div className="mb-[5px] flex items-baseline justify-between gap-2 text-[11.5px] leading-[15px]">
              <span className="max-w-[55%] shrink-0 truncate font-medium text-fg-2">{u.account.name}</span>
              <Summary u={u} now={now} fade={fade} />
            </div>
            {rowState(u) === 'loading' ? (
              <div className="skeleton h-[3px] rounded-full" />
            ) : (
              <Bar pct={tightest(u.windows)?.pct ?? 0} className={['h-[3px]', fade].join(' ')} />
            )}
          </div>
        </UsagePop>
      ))}
    </div>
  )
}
