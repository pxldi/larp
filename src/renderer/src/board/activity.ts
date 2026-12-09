import type { Activity } from '../../../../shared/board'

/** One line for a toast or the "since you last looked" box. */
export function describeActivity(e: Activity): string {
  if (e.kind === 'comment') return `commented: ${e.text}`
  if (e.kind === 'status') return `Status ${e.text}`
  return e.text
}
