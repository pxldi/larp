import { useLayoutEffect, useRef } from 'react'
import { DotGrid } from './engine'
import { Check } from 'lucide-react'
import { usePref } from '@/lib/prefs'
import type { DotKind } from './patterns.mts'
import './dots.css'

/**
 * An animated grid of dots for one kind of work. Changing `kind` morphs the dots into the new pattern;
 * the element stays mounted, so there is never a blank frame between two kinds.
 */
export function Dots({
  kind,
  size,
  grid = 5,
  colour,
  quiet = false,
  label
}: {
  kind: DotKind
  size: number
  grid?: 3 | 5
  /** Overrides the kind's own colour. */
  colour?: string
  /** Dimmer and slower, for work left in the background. */
  quiet?: boolean
  label?: string
}) {
  const el = useRef<HTMLSpanElement>(null)
  const engine = useRef<DotGrid | null>(null)
  // Zen: no grid and no frame loop, one still grey dot in its place.
  const zen = usePref('zen')
  useLayoutEffect(() => {
    if (zen) return
    const g = new DotGrid(el.current!, grid)
    engine.current = g
    return () => {
      g.destroy()
      engine.current = null
    }
  }, [grid, zen])
  useLayoutEffect(() => {
    engine.current?.set(kind, { colour: colour ?? null, quiet })
  }, [kind, colour, quiet, grid, zen])
  if (zen)
    return (
      <span key="still" role="img" aria-label={label ?? kind} data-dots-still className="grid shrink-0 place-items-center" style={{ width: size, height: size }}>
        {kind === 'off' ? null : kind === 'done' ? (
          <Check size={Math.round(size * 0.6)} className="text-fg-3" />
        ) : (
          <span className="rounded-full" style={{ width: Math.max(4, Math.round(size * 0.32)), height: Math.max(4, Math.round(size * 0.32)), background: 'color-mix(in oklab, var(--text) 45%, var(--bg))' }} />
        )}
      </span>
    )
  return <span key="grid" ref={el} role="img" aria-label={label ?? kind} className="dots" style={{ width: size, height: size }} />
}
