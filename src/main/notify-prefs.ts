// Which desktop notifications the person wants (Settings → Notifications). main/index.ts loads and saves them
// with the rest of app.json; the board's notifications read them here.
import type { NotifyPrefs } from '../../shared/app'

export const NOTIFY_DEFAULTS: NotifyPrefs = { attention: true, waiting: true, wakeups: false, board: true, sound: true }

let cur: NotifyPrefs = { ...NOTIFY_DEFAULTS }

export const notifyPrefs = (): NotifyPrefs => cur

export function setNotifyPrefs(n: Partial<NotifyPrefs> | undefined): NotifyPrefs {
  for (const k of Object.keys(NOTIFY_DEFAULTS) as (keyof NotifyPrefs)[]) if (typeof n?.[k] === 'boolean') cur = { ...cur, [k]: n[k] }
  return cur
}
