// Open the side panel on one thing: a file at its lines, a commit range in Changes, a page in the browser, a
// task in Tasks. The panel opens when it is closed, and a popped-out panel comes to the front. The cards an
// agent puts into the chat (show_in_panel) open through here; other cards can too.
import { toast } from 'sonner'
import type { PanelTarget } from '../../../../shared/panel.mts'
import { openPage } from './browser'
import { openChanges } from './reviews'
import { openFile, setSide } from './sidepanel'

const show = (session: string): void => {
  dispatchEvent(new CustomEvent('wusel:side-show', { detail: session }))
}

/**
 * Changes on a range typed as the range picker takes it, resolved now (a card from before a restart still names
 * commits that may be gone), in the session's own repository or in `repo`. A range that no longer resolves opens
 * Changes on the working copy and says why.
 */
async function showChanges(session: string, range: string | null, repo: string | null, own: boolean): Promise<void> {
  const root = own ? null : repo
  const err = await openChanges(session, { root, range: range ? { kind: 'text', text: range } : null })
  if (!err) return
  await openChanges(session, { root })
  toast(`Range not found: ${range}`, { description: err })
}

/** Show `t` in the session's side panel. `own`: for changes, whether the repository is the session's own. */
export function openPanel(session: string, t: PanelTarget, own = true): void {
  switch (t.kind) {
    case 'file':
      return openFile(session, t.path, t.line, t.end)
    case 'changes':
      return void showChanges(session, t.range, t.repo, own)
    case 'url':
      return openPage(session, t.url)
    case 'task':
      setSide(session, () => ({ open: true, tab: 'tasks', task: { id: t.task, at: Date.now() } }))
      return show(session)
  }
}
