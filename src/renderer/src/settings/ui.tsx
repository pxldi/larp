// The rows the settings are made of: a titled group, one setting with its control, a switch, and both bound
// to a preference (lib/prefs.ts) so a change applies at once.
import type { ReactNode } from 'react'
import { Seg } from '@/components/ComposerMenus'
import { type Pref, type PrefKey, setPref, usePref } from '@/lib/prefs'
import { cn } from '@/lib/utils'

/** A titled block of settings rows; `text` says more about the block, under its title. */
export function Group({ title, text, children, className }: { title?: string; text?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('mt-6 first:mt-0', className)}>
      {title && <h3 className={cn('text-[11.5px] font-medium text-fg-3', text ? 'mb-0.5' : 'mb-1.5')}>{title}</h3>}
      {text && <p className="mb-1.5 text-[11.5px] leading-relaxed text-fg-3/80">{text}</p>}
      <div className="divide-y divide-line rounded-xl border border-line bg-surface">{children}</div>
    </section>
  )
}

/** One setting: what it is on the left, its control on the right. */
export function Item({ label, text, children }: { label: string; text?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-4 px-3.5 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-fg">{label}</div>
        {text && <div className="mt-0.5 text-[11.5px] leading-relaxed text-fg-3">{text}</div>}
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  )
}

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        'relative h-5 w-9 rounded-full outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-[var(--ring)] disabled:opacity-50',
        on ? 'bg-brand' : 'bg-fg-3/30'
      )}
    >
      <span className={cn('absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.25)] transition-transform', on && 'translate-x-4')} />
    </button>
  )
}

type BoolKey = { [K in PrefKey]: Pref<K> extends boolean ? K : never }[PrefKey]

/** A setting that is on or off. */
export function PrefSwitch({ k, label, text }: { k: BoolKey; label: string; text?: ReactNode }) {
  const on = usePref(k) as boolean
  return (
    <Item label={label} text={text}>
      <Switch label={label} on={on} onChange={(v) => setPref(k, v as Pref<typeof k>)} />
    </Item>
  )
}

/** A setting with a few choices side by side. */
export function PrefSeg<K extends PrefKey>({
  k,
  label,
  text,
  options,
  width = 228
}: {
  k: K
  label: string
  text?: ReactNode
  options: { v: Pref<K>; label: string }[]
  width?: number
}) {
  const v = usePref(k)
  return (
    <Item label={label} text={text}>
      <div style={{ width }}>
        <Seg<Pref<K> & (string | number | null)> options={options as { v: Pref<K> & (string | number | null); label: string }[]} value={v as Pref<K> & (string | number | null)} onChange={(x) => setPref(k, x)} />
      </div>
    </Item>
  )
}
