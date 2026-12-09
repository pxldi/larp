// The renderer's half of the move from schnipsel's names to QUEST's (shared/quest-rename.mts): a board's own
// entries (`unread:schnipsel` → `unread:quest`) and its tab in the layout (`@board:schnipsel-2`). Main renames
// the trackers before the window opens, so this has to run before the layout and the board stores read
// localStorage, and before the first tracker list prunes tabs of ids it does not know.
import { renamedId } from '../../../../shared/quest-rename.mts'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

/** localStorage: set once the move ran, so a later tracker someone names `schnipsel` by hand keeps its entries. */
export const QUEST_MARK = 'wusel.quest'

/** The board store's entries per tracker (board/store.tsx). */
const ENTRY = /^(order|unread|backlog|done|doneOpen):(.+)$/
/** A board tab inside the layout, and at the end of a key such as `side:@board:schnipsel-2`. */
const TAB = /"@board:(schnipsel(?:-\d+)?)"/g
const TAB_KEY = /@board:(schnipsel(?:-\d+)?)$/

export function renameBoards(s: Store): void {
  if (s.getItem(QUEST_MARK)) return
  const keys: string[] = []
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i)
    if (k) keys.push(k)
  }
  for (const k of keys) {
    const m = ENTRY.exec(k)
    const to = m ? `${m[1]}:${renamedId(m[2])}` : k.replace(TAB_KEY, (_, id: string) => `@board:${renamedId(id)}`)
    if (to === k) continue
    if (s.getItem(to) == null) s.setItem(to, s.getItem(k)!)
    s.removeItem(k)
  }
  const layout = s.getItem('layout')
  if (layout) s.setItem('layout', layout.replace(TAB, (_, id: string) => `"@board:${renamedId(id)}"`))
  s.setItem(QUEST_MARK, 'done')
}
