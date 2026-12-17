import type { CSSProperties } from 'react'
import icon from '../../../../build/larp.svg'
import { APP_NAME } from '../../../../shared/brand.mts'

export function Wordmark({ caps, className, style }: { caps: number; className?: string; style?: CSSProperties }) {
  return (
    <span role="img" aria-label={APP_NAME} className={className} style={{ display: 'inline-flex', alignItems: 'baseline', fontSize: caps / 0.72, lineHeight: 1, ...style }}>
      <span className="font-semibold tracking-[-0.045em]">Atlas</span>
      <span className="ml-[0.48em] text-[0.63em] font-medium tracking-[0.12em] text-fg-3">ADE</span>
    </span>
  )
}

/** The app icon at `size` CSS px. */
export function BrandIcon({ size, className, ...rest }: { size: number; className?: string; 'data-logo'?: string }) {
  return <img src={icon} alt="" width={size} height={size} className={className} draggable={false} {...rest} />
}
