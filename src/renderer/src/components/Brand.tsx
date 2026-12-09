// The LARP icon and wordmark. The wordmark is drawn inline so it stays sharp at any size and takes the
// text colour of the theme; its path comes from build/wordmark.svg, the one source the README variants
// are made from too (scripts/icons.sh).
import type { CSSProperties } from 'react'
import icon from '../../../../build/larp.svg'
import source from '../../../../build/wordmark.svg?raw'

const viewBox = /viewBox="([^"]+)"/.exec(source)?.[1] ?? '0 0 1 1'
const d = /\sd="([^"]+)"/.exec(source)?.[1] ?? ''
const [, , vw, vh] = viewBox.split(' ').map(Number)
/** The capitals fill 710 of the 734 units the viewBox is high; the rest is margin for the rounded strokes. */
const CAPS = 710 / vh

/** "LARP" with capitals `caps` CSS px high, in the current text colour. */
export function Wordmark({ caps, className, style }: { caps: number; className?: string; style?: CSSProperties }) {
  const h = caps / CAPS
  return (
    <svg viewBox={viewBox} width={(h * vw) / vh} height={h} role="img" aria-label="LARP" className={className} style={style}>
      <path fill="currentColor" d={d} />
    </svg>
  )
}

/** The app icon at `size` CSS px. */
export function BrandIcon({ size, className, ...rest }: { size: number; className?: string; 'data-logo'?: string }) {
  return <img src={icon} alt="" width={size} height={size} className={className} draggable={false} {...rest} />
}
