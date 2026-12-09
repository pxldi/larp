// Plan usage at the bottom of the sidebar: one meter per account, its name above the windows its plan has
// (session, week, model-scoped weeks), with when they reset.
import { Hint } from '@/components/ui/tooltip'
import { useEffect, useState } from 'react'
import type { AccountUsage } from '../../../../shared/app'

const tone = (p: number): string => (p >= 80 ? 'var(--bad)' : p >= 50 ? 'var(--warn)' : 'var(--ok)')
/** The same steps for the percentage as text, darker in light mode. */
const textTone = (p: number): string => (p >= 80 ? 'var(--bad-text)' : p >= 50 ? 'var(--warn-text)' : 'var(--ok-text)')

function until(iso: string | null, now: number): string {
  if (!iso) return ''
  const m = Math.max(0, Math.round((Date.parse(iso) - now) / 60_000))
  if (m < 60) return `${m} min`
  if (m < 24 * 60) return `${Math.floor(m / 60)} h ${m % 60} min`
  return new Date(iso).toLocaleDateString('en-GB', { weekday: 'short' })
}

const time = (iso: string): string => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

function tooltip(u: AccountUsage): string {
  const parts = [`${u.account.name}: plan usage`]
  if (u.problem) parts.push(u.problem, ...(u.hint ? [u.hint] : []))
  if (u.updatedAt) parts.push(`updated ${time(u.updatedAt)}`)
  return parts.join('\n')
}

export function UsageMeter({ rail }: { rail: boolean }) {
  const [list, setList] = useState<AccountUsage[]>([])
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    void window.wusel.usage().then(setList)
    const off = window.wusel.onUsage(setList)
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => {
      off()
      clearInterval(t)
    }
  }, [])
  if (!list.length) return null
  if (rail)
    return (
      <div className="flex flex-col items-center gap-2.5 py-2">
        {list.map((u) => (
          <Hint key={u.account.id} side="right" label={[tooltip(u), ...u.windows.map((w) => `${w.label} ${Math.round(w.pct)}%`)].join('\n')}>
          <div className="flex gap-1">
            {u.windows.length ? (
              u.windows.slice(0, 2).map((w) => (
                <span key={w.label} className="flex h-8 w-1.5 flex-col justify-end overflow-hidden rounded-full bg-[var(--border)]">
                  <span className="block w-full rounded-full" style={{ height: `${Math.min(100, w.pct)}%`, background: tone(w.pct) }} />
                </span>
              ))
            ) : (
              <span className="h-8 w-1.5 rounded-full border border-dashed border-[var(--border-strong)]" />
            )}
          </div>
          </Hint>
        ))}
      </div>
    )
  return (
    <div className="space-y-3 border-t border-line/70 px-[13px] pt-3 pb-2">
      {list.map((u) => (
        <Hint key={u.account.id} side="right" label={tooltip(u)}>
        <section className="space-y-1.5">
          <h3 className="truncate text-[10.5px] font-semibold tracking-[0.04em] text-fg-3 uppercase">{u.account.name}</h3>
          {u.problem && !u.windows.length && <p className="text-[11px] text-fg-3">{u.problem}</p>}
          {u.windows.map((w) => (
            <div key={w.label}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-[11px]">
                <span className="truncate font-medium text-fg-2">{w.label}</span>
                <span className="shrink-0 text-fg-3 tabular-nums">
                  <span style={{ color: textTone(w.pct) }} className="font-medium">
                    {Math.round(w.pct)}%
                  </span>
                  {w.resetsAt && (
                    <Hint label={`Resets ${new Date(w.resetsAt).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`}>
                      <span> · {until(w.resetsAt, now)}</span>
                    </Hint>
                  )}
                </span>
              </div>
              <div className="h-1 overflow-hidden rounded-full bg-[var(--border)]">
                <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.min(100, w.pct)}%`, background: tone(w.pct) }} />
              </div>
            </div>
          ))}
        </section>
        </Hint>
      ))}
    </div>
  )
}
