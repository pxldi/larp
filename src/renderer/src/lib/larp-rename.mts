// The renderer's half of the move from the app's old names (shared/migrate.mts has main's): localStorage keys
// `wusel.<x>` (and `agentdash.<x>` from before that) become `larp.<x>`. A key the new name already has stays
// as it is. Runs on every start; once moved there is nothing left to move.
import { APP_ID, OLD_ID } from '../../../../shared/brand.mts'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

const OLD_PREFIXES = [`${OLD_ID}.`, 'agentdash.']

export function renameKeys(s: Store): void {
  const keys: string[] = []
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i)
    if (k) keys.push(k)
  }
  for (const k of keys) {
    const old = OLD_PREFIXES.find((p) => k.startsWith(p))
    if (!old) continue
    const to = `${APP_ID}.${k.slice(old.length)}`
    if (s.getItem(to) == null) s.setItem(to, s.getItem(k)!)
    s.removeItem(k)
  }
}
