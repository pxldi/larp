import { useLayoutEffect, useRef } from 'react'
import { DotGrid } from './engine'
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
  useLayoutEffect(() => {
    const g = new DotGrid(el.current!, grid)
    engine.current = g
    return () => {
      g.destroy()
      engine.current = null
    }
  }, [grid])
  useLayoutEffect(() => {
    engine.current?.set(kind, { colour: colour ?? null, quiet })
  }, [kind, colour, quiet, grid])
  return <span key="grid" ref={el} role="img" aria-label={label ?? kind} className="dots" style={{ width: size, height: size }} />
}
