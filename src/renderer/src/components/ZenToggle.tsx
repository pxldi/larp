// The logo spot in the title bar is zen mode's switch. Normal: the LARP icon and wordmark, a click turns zen on.
// Zen: both are gone and a small grey ensō sits in their place; a click turns zen off.
import { toggleZen, usePref } from '@/lib/prefs'
import { KEYS } from '@/lib/shortcuts'
import { BrandIcon, Wordmark } from './Brand'
import { Hint } from './ui/tooltip'

/** An open brush circle, drawn as one stroke: the gap at the top right keeps it from reading as a status ring. */
export function Enso({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className={className}>
      <path d="M17.6 4.6A8.6 8.6 0 1 0 20.4 11" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  )
}

export function ZenToggle() {
  const zen = usePref('zen')
  return (
    <Hint label={zen ? 'Leave zen mode' : 'Zen mode'} keys={KEYS.zen} side="bottom">
      <button
        type="button"
        onClick={() => toggleZen()}
        aria-label={zen ? 'Leave zen mode' : 'Zen mode'}
        aria-pressed={zen}
        data-zen-toggle
        className={[
          'no-drag flex items-center rounded-md outline-none',
          zen ? 'size-6 justify-center text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg-2' : 'gap-1.5 text-fg'
        ].join(' ')}
      >
        {zen ? (
          <Enso size={15} />
        ) : (
          <>
            <BrandIcon size={24} data-logo="titlebar" />
            <Wordmark caps={16} />
          </>
        )}
      </button>
    </Hint>
  )
}
