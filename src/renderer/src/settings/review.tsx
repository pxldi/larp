import { useEffect, useState } from 'react'
import type { TrackerInfo } from '../../../../shared/board'
import type { ReviewSettings as Settings } from '../../../../shared/review-queue.mts'
import { errText, ErrorText } from '../setup/parts'
import { Group, Item, Switch } from './ui'

const input =
  'h-8 rounded-md border border-line bg-surface-2 px-2.5 text-[13px] text-fg outline-none placeholder:text-fg-3 hover:border-line-strong focus:border-[var(--ring)] disabled:opacity-50'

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
      setS,
      (e: Error) => setErr(errText(e))
    )
  }
  return (
    <>
      <Group
        title="Accept"
        text="A session lands in To review when its turn ended with work to look at: changes against its base branch, a PR, attached results, or it archived itself after working. Accept never merges or pushes."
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
      {err && <ErrorText>{err}</ErrorText>}
    </>
  )
}
