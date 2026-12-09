// Open the side panel on one thing: a file at its lines, a commit range in Changes, a page in the browser, a
// task in Tasks. The panel opens when it is closed, and a popped-out panel comes to the front. The cards an
// agent puts into the chat (show_in_panel) open through here; other cards can too.
import { toast } from 'sonner'
import type { PanelTarget } from '../../../../shared/panel.mts'
import { openPage } from './browser'
import { openFile, setSide } from './sidepanel'

const show = (session: string): void => {
  dispatchEvent(new CustomEvent('wusel:side-show', { detail: session }))
}

/**
 * Changes on a range typed as the range picker takes it, resolved now (a card from before a restart still
 * names commits that may be gone). `own` false: a repository other than the session's, which Changes cannot
 * show yet; it opens on the session's own and says so.
 */
async function openChanges(session: string, range: string | null, repo: string | null, own: boolean): Promise<void> {
  if (!own) {
    setSide(session, () => ({ open: true, tab: 'changes', range: null, step: null }))
    show(session)
    toast(`Changes shows this session's repository only`, { description: `${repo ?? 'That repository'} cannot be shown here yet.` })
    return
  }
  if (!range) {
    setSide(session, () => ({ open: true, tab: 'changes', range: null, step: null }))
    return show(session)
  }
  const r = await window.files.resolve(session, { kind: 'text', text: range }).catch((e: Error) => ({ error: e.message }))
  if ('error' in r) {
    setSide(session, () => ({ open: true, tab: 'changes' }))
    show(session)
    toast(`Range not found: ${range}`, { description: r.error })
    return
  }
  setSide(session, () => ({ open: true, tab: 'changes', range: r.range, step: null }))
  show(session)
}

/** Show `t` in the session's side panel. `own`: for changes, whether the repository is the session's own. */
export function openPanel(session: string, t: PanelTarget, own = true): void {
  switch (t.kind) {
    case 'file':
      return openFile(session, t.path, t.line, t.end)
    case 'changes':
      return void openChanges(session, t.range, t.repo, own)
    case 'url':
      return openPage(session, t.url)
    case 'task':
      setSide(session, () => ({ open: true, tab: 'tasks', task: { id: t.task, at: Date.now() } }))
      return show(session)
  }
}
