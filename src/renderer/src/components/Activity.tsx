import { Dots } from './dots/Dots'

/** What Claude is busy with; each kind has a dot pattern of its own (see dots/patterns.mts). */
export type ActivityKind = 'think' | 'command' | 'read' | 'edit' | 'web' | 'agent' | 'tool'

/** The tool behind a kind of activity. */
export function kindOf(tool: string | null): ActivityKind {
  if (!tool) return 'think'
  if (/^(Bash|BashOutput|KillShell|Monitor)$/.test(tool)) return 'command'
  if (/^(Read|Grep|Glob|LS|NotebookRead)$/.test(tool)) return 'read'
  if (/^(Edit|MultiEdit|Write|NotebookEdit|TodoWrite|TaskCreate|TaskUpdate)$/.test(tool)) return 'edit'
  if (/^(WebFetch|WebSearch)$/.test(tool)) return 'web'
  if (/^(Agent|Task)$/.test(tool)) return 'agent'
  return 'tool'
}

/**
 * The pattern for an activity. A new activity morphs the dots of the old one into the new pattern.
 * `done` settles the dots into a tick at the end of a turn. `quiet` is for work left in the background:
 * dimmer and slower. Each kind brings its own colour unless `color` is given.
 */
export function ActivityLoader({ kind, size = 16, color, quiet = false, grid }: { kind: ActivityKind | 'done'; size?: number; color?: string; quiet?: boolean; grid?: 3 | 5 }) {
  return <Dots kind={kind} size={size} colour={color} quiet={quiet} grid={grid} />
}

/** The small one, for lists and rows: a light running round a 3×3 grid. */
export function MiniLoader({ size = 14, color = 'var(--accent)' }: { size?: number; color?: string }) {
  return <Dots kind="spin" grid={3} size={size} colour={color} label="working" />
}
