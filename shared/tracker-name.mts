// The name of the tool behind a tracker, for labels like "Open in Jira". A tracker's own name is the board's
// ("Side project"), which reads wrong on a button that opens the tool.
import type { TrackerKind } from './board.ts'

const TOOL: Record<string, string> = { jira: 'Jira', schnipsel: 'schnipsel', demo: 'Jira' }

/** "Jira", "schnipsel"; a kind wusel does not know keeps the tracker's name. */
export const toolName = (t: { kind: TrackerKind; name: string }): string => TOOL[t.kind] ?? t.name
