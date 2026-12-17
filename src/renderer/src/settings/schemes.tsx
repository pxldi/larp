// Settings → General → Color scheme: one card per scheme with a strip of its colours. A scheme with both
// variants follows the Theme; a dark-only one cannot be picked in a light window, and when the window turns
// light under it (System at day) the choice stays and Atlas ADE's light palette shows until it is dark again.
import { useSyncExternalStore } from 'react'
import { setPref, usePref } from '@/lib/prefs'
import { cn } from '@/lib/utils'
import { resolveScheme, SCHEMES, type Scheme } from '../themes/schemes.mts'

/** Whether the window is dark right now (the `dark` class App and theme-boot set). */
function useDark(): boolean {
  return useSyncExternalStore(
    (l) => {
      const o = new MutationObserver(l)
      o.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
      return () => o.disconnect()
    },
    () => document.documentElement.classList.contains('dark')
  )
}

function Card({ s, dark, on }: { s: Scheme; dark: boolean; on: boolean }) {
  const blocked = !dark && !s.light
  // A dark-only scheme shows its dark colours on the card, even in a light window.
  const v = (dark ? s.dark : (s.light ?? s.dark)).tokens
  const note = blocked ? (on ? "Dark only. Atlas ADE's light colours show until the theme is dark." : 'Dark only. Pick it with a dark theme.') : s.light ? 'Dark + light' : 'Dark only'
  const variants = s.light && s.light.name !== s.dark.name ? `${s.light.name} in light, ${s.dark.name} in dark` : undefined
  return (
    <button
      role="radio"
      aria-checked={on}
      aria-disabled={blocked && !on}
      title={variants}
      data-scheme-card={s.id}
      onClick={() => !blocked && setPref('look.scheme', s.id)}
      className={cn(
        'flex min-w-0 flex-col gap-2 rounded-lg border p-2 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-[var(--ring)]',
        on ? 'border-brand bg-brand-soft' : 'border-line hover:border-line-strong hover:bg-surface-hover',
        blocked && !on && 'cursor-not-allowed opacity-55 hover:border-line hover:bg-transparent'
      )}
    >
      <span aria-hidden className="flex h-7 overflow-hidden rounded-md border border-line">
        <span className="flex-[3]" style={{ background: v.bg }} />
        <span className="flex-[3]" style={{ background: v.surface }} />
        <span className="flex-[2]" style={{ background: v.accent }} />
        <span className="flex-[2]" style={{ background: v['code-string'] }} />
      </span>
      <span className="min-w-0 px-0.5">
        <span className="block truncate text-[12px] font-medium text-fg">{s.name}</span>
        <span className={cn('block text-[11px] leading-snug', blocked && on ? 'text-[var(--warn-text)]' : 'text-fg-3')}>{note}</span>
      </span>
    </button>
  )
}

export function SchemeRow() {
  const id = usePref('look.scheme')
  const dark = useDark()
  const current = resolveScheme(id, dark).scheme.id
  return (
    <div className="px-3.5 py-3">
      <div className="text-[13px] font-medium text-fg">Color scheme</div>
      <div className="mt-0.5 text-[11.5px] leading-relaxed text-fg-3">
        Picks the dark or light variant to match the theme. The terminal and code take its colours too.
      </div>
      <div role="radiogroup" aria-label="Color scheme" className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-2">
        {SCHEMES.map((s) => (
          <Card key={s.id} s={s} dark={dark} on={s.id === current} />
        ))}
      </div>
    </div>
  )
}
