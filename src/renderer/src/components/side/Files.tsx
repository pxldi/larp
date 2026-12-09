import type { Session } from '../../../../../shared/protocol'
import { setSide, type SideState } from '@/lib/sidepanel'
import { Explorer } from './Explorer'
import { Reader } from './Reader'

/** The Files tab: the explorer, or the reader on the open file with a way back to the tree. */
export function FilesTab({ s, state }: { s: Session; state: SideState }) {
  if (state.tree || !state.file) return <Explorer key={s.id} s={s} current={state.file?.path ?? null} />
  return <Reader s={s} file={state.file} recent={state.recent} onBack={() => setSide(s.id, () => ({ tree: true }))} />
}
