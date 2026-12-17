import { useEffect, useState } from 'react'
import type { Resources } from '../../../../shared/resources.mts'
import { Hint } from './ui/tooltip'

const pct = (value: number | null | undefined): string => value == null ? '–' : `${Math.round(value)}%`
const gib = (n: number): string => (n / 2 ** 30).toFixed(1)
const memory = (m: Resources['ram']): string =>
  m ? `${gib(m.used)} of ${gib(m.total)} GiB used · ${gib(m.total - m.used)} GiB available` : 'Unavailable'

export function SystemMeter() {
  const [sample, setSample] = useState<Resources | null>(null)
  useEffect(() => {
    let closed = false
    let reading = false
    const refresh = async (): Promise<void> => {
      if (reading || document.hidden) return
      reading = true
      const next = await window.larp.resources().catch(() => null)
      if (!closed) setSample(next)
      reading = false
    }
    void refresh()
    const timer = setInterval(refresh, 3000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      closed = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  const ram = sample?.ram
  const values = { CPU: pct(sample?.cpu), GPU: pct(sample?.gpu), RAM: pct(ram && 100 * ram.used / ram.total) }
  return (
    <Hint side="right" align="end" label={
      <span className="grid gap-1 whitespace-nowrap py-1 tabular-nums">
        <span>CPU {values.CPU} · GPU {values.GPU}</span>
        <span>RAM · {memory(ram ?? null)}</span>
        <span>VRAM · {memory(sample?.vram ?? null)}</span>
      </span>
    }>
      <div data-system-meter="" tabIndex={0} className="flex shrink-0 items-center justify-between gap-1 border-t border-line px-3 pt-3 pb-1.5 text-[11px] tabular-nums">
        {Object.entries(values).map(([name, value]) => (
          <span key={name} className="whitespace-nowrap text-fg-3">{name} <span className="font-medium text-fg-2">{value}</span></span>
        ))}
      </div>
    </Hint>
  )
}
