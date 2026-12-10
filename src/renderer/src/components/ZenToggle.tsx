// The logo spot in the title bar is zen mode's switch. Normal: the LARP icon and wordmark, a click turns zen on.
// Zen: both are gone and a small grey ensō sits in their place; a click turns zen off.
import { toggleZen, usePref } from '@/lib/prefs'
import { KEYS } from '@/lib/shortcuts'
import { BrandIcon, Wordmark } from './Brand'
import { Hint } from './ui/tooltip'

// One brushed ensō as filled outlines: the stroke lands heavy at eleven o'clock, runs counter-clockwise and thins,
// and its last part splits into three dry-brush streaks before the gap at the top right. Filled shapes keep the
// thick-to-thin weight that a stroked circle cannot have.
const ENSO = [
  'M6.5 2.9 L6.0 3.2 L5.6 3.5 L5.1 3.8 L4.7 4.2 L4.3 4.6 L3.9 5.0 L3.6 5.5 L3.2 5.9 L2.9 6.4 L2.6 6.8 L2.3 7.3 L2.0 7.8 L1.8 8.3 L1.6 8.9 L1.5 9.4 L1.5 10.0 L1.5 10.6 L1.5 11.1 L1.6 11.7 L1.6 12.2 L1.7 12.8 L1.7 13.3 L1.8 13.9 L1.8 14.4 L2.0 14.9 L2.1 15.5 L2.4 15.9 L2.7 16.4 L3.0 16.9 L3.3 17.3 L3.6 17.7 L3.9 18.2 L4.2 18.6 L4.5 19.1 L4.9 19.5 L5.2 19.9 L5.7 20.3 L6.1 20.6 L6.6 20.8 L7.1 21.0 L7.7 21.2 L8.2 21.3 L8.7 21.4 L9.2 21.5 L9.8 21.6 L10.3 21.7 L10.8 21.8 L11.3 21.8 L11.8 21.8 L12.3 21.8 L12.9 21.7 L13.4 21.7 L13.9 21.5 L14.4 21.4 L14.9 21.3 L15.4 21.1 L15.8 20.9 L16.3 20.7 L16.8 20.5 L17.2 20.2 L17.6 19.9 L18.0 19.6 L18.4 19.2 L18.8 18.9 L19.1 18.5 L19.4 18.1 L19.7 17.6 L19.9 17.2 L20.1 16.7 L20.3 16.2 L20.4 15.8 L20.5 15.3 L20.6 14.8 L20.8 14.3 L20.9 13.9 L21.0 13.4 L21.0 12.9 L20.9 12.4 L20.8 12.0 L20.7 11.5 L20.5 11.1 L19.3 11.2 L19.2 11.6 L19.0 12.0 L18.7 12.3 L18.5 12.7 L18.2 13.0 L18.1 13.3 L18.0 13.6 L18.0 13.9 L17.9 14.3 L17.8 14.6 L17.7 14.9 L17.5 15.2 L17.3 15.5 L17.0 15.7 L16.8 15.9 L16.6 16.2 L16.3 16.4 L16.1 16.7 L15.9 16.9 L15.7 17.2 L15.4 17.4 L15.1 17.6 L14.8 17.7 L14.5 17.8 L14.1 17.8 L13.8 17.8 L13.4 17.8 L13.1 17.8 L12.8 17.8 L12.5 17.8 L12.2 17.9 L11.9 17.9 L11.6 18.0 L11.2 18.0 L10.9 18.0 L10.6 17.9 L10.3 17.8 L10.0 17.7 L9.7 17.5 L9.4 17.4 L9.1 17.3 L8.8 17.1 L8.6 17.0 L8.3 16.8 L8.0 16.6 L7.8 16.4 L7.6 16.2 L7.4 15.9 L7.2 15.6 L7.1 15.3 L7.0 15.0 L6.9 14.8 L6.7 14.5 L6.6 14.2 L6.6 13.9 L6.5 13.6 L6.4 13.3 L6.4 13.0 L6.3 12.7 L6.2 12.4 L6.1 12.1 L6.1 11.8 L6.0 11.5 L6.0 11.2 L6.1 10.9 L6.2 10.5 L6.3 10.3 L6.4 10.0 L6.6 9.7 L6.8 9.5 L6.9 9.2 L7.1 8.9 L7.2 8.7 L7.4 8.4 L7.6 8.2 L7.8 7.9 L8.0 7.8 L8.3 7.6 L8.6 7.5 L8.8 7.3 L9.1 7.2 L9.5 6.8 L9.8 6.4 L10.0 5.8 L10.0 5.2 L9.9 4.5 L9.6 3.9 L9.2 3.4 L8.7 3.0 L8.2 2.7 L7.6 2.6 L7.0 2.7Z',
  'M19.0 14.2 L19.0 13.9 L19.1 13.6 L19.2 13.3 L19.3 13.0 L19.3 12.6 L19.4 12.3 L19.5 12.0 L19.5 11.6 L19.4 11.3 L19.4 11.0 L19.3 10.7 L19.2 10.3 L19.0 10.0 L18.9 9.7 L18.8 9.4 L18.6 9.2 L18.5 8.9 L18.3 8.6 L18.1 8.3 L17.9 8.1 L17.7 7.8 L17.5 7.6 L17.4 7.7 L17.7 7.9 L17.9 8.1 L18.0 8.4 L18.1 8.7 L18.2 9.0 L18.3 9.3 L18.4 9.6 L18.4 9.9 L18.6 10.2 L18.6 10.5 L18.6 10.8 L18.7 11.1 L18.7 11.4 L18.7 11.7 L18.6 12.0 L18.6 12.3 L18.5 12.6 L18.4 12.8 L18.3 13.1 L18.2 13.4 L18.1 13.7 L18.0 13.9Z',
  'M20.0 14.9 L20.1 14.5 L20.2 14.1 L20.2 13.8 L20.3 13.4 L20.4 13.0 L20.5 12.7 L20.5 12.3 L20.6 11.9 L20.6 11.5 L20.6 11.2 L20.5 10.8 L20.5 10.4 L20.3 10.0 L20.2 9.7 L20.1 9.3 L19.9 9.0 L19.7 8.7 L19.6 8.3 L19.4 8.0 L19.2 7.7 L18.9 7.4 L18.7 7.1 L18.4 6.8 L18.1 6.6 L17.8 6.4 L17.5 6.2 L17.2 6.0 L16.9 5.9 L16.6 5.7 L16.3 5.4 L16.3 5.5 L16.6 5.7 L16.9 5.9 L17.1 6.2 L17.3 6.4 L17.6 6.6 L17.9 6.8 L18.1 7.1 L18.3 7.4 L18.6 7.6 L18.7 7.9 L18.8 8.3 L19.0 8.6 L19.1 8.9 L19.2 9.2 L19.3 9.6 L19.4 9.9 L19.5 10.2 L19.5 10.6 L19.6 10.9 L19.7 11.2 L19.6 11.6 L19.6 11.9 L19.5 12.3 L19.4 12.6 L19.3 12.9 L19.2 13.2 L19.2 13.5 L19.0 13.8 L18.9 14.2 L18.9 14.5Z',
  'M20.8 14.5 L20.8 14.1 L20.9 13.7 L21.1 13.3 L21.2 12.9 L21.2 12.5 L21.3 12.1 L21.3 11.7 L21.3 11.3 L21.2 10.9 L21.2 10.5 L21.1 10.1 L20.9 9.7 L20.8 9.3 L20.7 9.0 L20.5 8.6 L20.3 8.2 L20.1 7.9 L20.0 7.5 L19.7 7.2 L19.5 6.9 L19.2 6.6 L18.9 6.3 L18.6 6.1 L18.3 5.8 L18.2 5.9 L18.6 6.1 L18.8 6.4 L19.1 6.7 L19.3 7.0 L19.5 7.3 L19.7 7.7 L19.8 8.0 L20.0 8.4 L20.1 8.8 L20.2 9.1 L20.3 9.5 L20.4 9.8 L20.5 10.2 L20.6 10.6 L20.6 11.0 L20.6 11.3 L20.6 11.7 L20.6 12.1 L20.5 12.5 L20.4 12.8 L20.3 13.2 L20.2 13.6 L20.1 13.9 L20.0 14.3Z',
]

/** The zen mark, in the text colour. */
export function ZenIcon({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      {ENSO.map((d) => (
        <path key={d.slice(0, 12)} d={d} />
      ))}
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
            <BrandIcon size={24} data-logo="titlebar" />
            <Wordmark caps={16} />
          </>
        )}
      </button>
    </Hint>
  )
}
