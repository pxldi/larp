// The logo spot in the title bar is zen mode's switch. Normal: the Atlas ADE icon and wordmark, a click turns zen on.
// Zen: both are gone and a small grey lotus sits in their place; a click turns zen off.
import { toggleZen, usePref } from '@/lib/prefs'
import { KEYS } from '@/lib/shortcuts'
import { BrandIcon, Wordmark } from './Brand'
import { Hint } from './ui/tooltip'

// A lotus in outline at the weight of the Lucide icons beside it; the side petals open wide and low on a round base,
// so at 16-18 px it does not read as a crown or a tulip. One stroke runs from the left side petal's inner edge round
// the base to the right one and ends on the centre petal's outline, so the shape needs no mask.
const PETAL = 'M12 4.5C14.14 6.55 15.15 9.5 15.15 12.1C15.15 14.9 14 16.7 12 18.6C10 16.7 8.85 14.9 8.85 12.1C8.85 9.5 9.86 6.55 12 4.5Z'
const CUP =
  'M9.31 14.87C7.13 11.64 4.6 10.41 2.25 10.5C2.55 15.7 6.5 19.2 12 19.2C17.5 19.2 21.45 15.7 21.75 10.5C19.4 10.41 16.87 11.64 14.69 14.87'

/** The zen mark, in the text colour. */
export function ZenIcon({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <path d={PETAL} />
      <path d={CUP} />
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
          <ZenIcon size={18} />
        ) : (
          <>
            <BrandIcon size={20} data-logo="titlebar" />
            <Wordmark caps={12} />
          </>
        )}
      </button>
    </Hint>
  )
}
