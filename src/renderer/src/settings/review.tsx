// Settings → Review: what Accept does besides taking the card (archive the session, move its ticket to a column of
// its board) and the time the end-of-day report opens on its own. Saved in config.json `review`; the queue works
// with the manager off.
import { useEffect, useState } from 'react'
import type { TrackerInfo } from '../../../../shared/board'
import type { ReviewSettings as Settings } from '../../../../shared/review-queue.mts'
import { errText, ErrorText } from '../setup/parts'
import { Group, Item, Switch } from './ui'

const input =
  'h-8 rounded-md border border-line bg-surface-2 px-2.5 text-[13px] text-fg outline-none placeholder:text-fg-3 hover:border-line-strong focus:border-[var(--ring)] disabled:opacity-50'

/** Asked by the timer in the window when the time changes (components/ReviewEvening.tsx). */
export const REVIEW_SETTINGS_EVENT = 'larp:review-settings'

export function ReviewSettings() {
  const [s, setS] = useState<Settings | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [boards, setBoards] = useState<{ t: TrackerInfo; columns: string[] }[]>([])
  useEffect(() => {
    void window.reviewQueue.settings().then(setS, (e: Error) => setErr(errText(e)))
    void window.board.trackers().then(async (l) => {
      const out: { t: TrackerInfo; columns: string[] }[] = []
      for (const t of l.trackers) {
        const b = await window.board.boot(t.id).catch(() => null)
        out.push({ t, columns: b?.snapshot?.columns.map((c) => c.name) ?? [] })
      }
      setBoards(out)
    }, () => {})
  }, [])
  const change = (patch: Partial<Settings>): void => {
    setErr(null)
    void window.reviewQueue.saveSettings(patch).then(
      (next) => {
        setS(next)
        window.dispatchEvent(new Event(REVIEW_SETTINGS_EVENT))
      },
      (e: Error) => setErr(errText(e))
    )
  }
  return (
    <>
      <Group
        title="Accept"
        text="A session lands in To review (Daily tab) when its turn ended with work to look at: changes against its base branch, a PR, attached results, or it archived itself after working. Accept never merges or pushes."
      >
        <Item label="Archive the session" text="Accept also stops and archives it. Undo brings it back.">
          <Switch label="Archive the session on Accept" on={!!s?.archive} disabled={!s} onChange={(archive) => change({ archive })} />
        </Item>
        {boards.map(({ t, columns }) => (
          <Item key={t.id} label={`Move its ticket on ${t.name}`} text="A session linked to a ticket of this board: Accept moves the ticket into this column. Undo moves it back.">
            <select
              data-review-column={t.id}
              aria-label={`Column on ${t.name}`}
              disabled={!s}
              value={s?.columns[t.id] ?? ''}
              onChange={(e) => change({ columns: { [t.id]: e.target.value || null } } as unknown as Partial<Settings>)}
              className={`${input} w-[200px]`}
            >
              <option value="">Leave it</option>
              {[...new Set([...columns, ...(s?.columns[t.id] && !columns.includes(s.columns[t.id]) ? [s.columns[t.id]] : [])])].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Item>
        ))}
      </Group>
      <Group title="End of day" text="What got done today, what is open, what waits for review and today's cost. With the manager on, it writes a short summary and three priorities for tomorrow, which tomorrow's Daily plan starts from.">
        <Item label="Open it on its own at" text="Once a day, at this time or at the first start after it. Off: the manager's row and the palette open it.">
          <div className="flex items-center gap-2">
            <input
              type="time"
              data-review-evening-at=""
              aria-label="Time the end-of-day report opens"
              disabled={!s?.eveningAt}
              value={s?.eveningAt ?? '18:00'}
              onChange={(e) => e.target.value && change({ eveningAt: e.target.value })}
              className={`${input} w-[110px]`}
            />
            <Switch label="Open the end-of-day report on its own" on={!!s?.eveningAt} disabled={!s} onChange={(on) => change({ eveningAt: on ? (s?.eveningAt ?? '18:00') : null })} />
          </div>
        </Item>
      </Group>
      {err && <ErrorText>{err}</ErrorText>}
    </>
  )
}
