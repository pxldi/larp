// Settings → Manager, its level (shared/manager-auto.mts): Observe, Suggest or Auto, and what Auto may do itself.
// Each Auto switch is one kind of action, logged in the manager's tab with Undo where possible. What it never does
// (answer a permission, merge, push, delete, write outside LARP, change its soul or these settings) is enforced in
// the daemon and has no switch.
import { useState } from 'react'
import { AUTO_BUDGET_MAX, AUTO_COLUMN_MAX, AUTO_SWITCHES, LEVELS, type AutoConfig, type Level } from '../../../../shared/manager-auto.mts'
import type { ManagerConfig } from '../../../../shared/manager.mts'
import { Seg } from '@/components/ComposerMenus'
import { Group, Item, Switch } from './ui'

const PER_DAY: { v: number; label: string }[] = [
  { v: 1, label: '1' },
  { v: 3, label: '3' },
  { v: 5, label: '5' },
  { v: 10, label: '10' }
]
const PER_HOUR: { v: number; label: string }[] = [
  { v: 5, label: '5' },
  { v: 10, label: '10' },
  { v: 20, label: '20' }
]

const withValue = (opts: { v: number; label: string }[], v: number | undefined): { v: number; label: string }[] =>
  v === undefined || opts.some((o) => o.v === v) ? opts : [...opts, { v, label: String(v) }].sort((a, b) => a.v - b.v)

const field = 'h-8 rounded-md border border-line bg-surface-2 px-2.5 text-[13px] text-fg outline-none placeholder:text-fg-3 hover:border-line-strong focus:border-[var(--ring)]'

export function AutoSettings({ m, change }: { m: ManagerConfig | undefined; change: (patch: Partial<ManagerConfig>) => void }) {
  const [column, setColumn] = useState<string | null>(null)
  const [budget, setBudget] = useState<string | null>(null)
  const level = m?.level ?? 'suggest'
  const auto = (patch: Partial<AutoConfig>): void => change({ auto: patch } as unknown as Partial<ManagerConfig>)
  const saveColumn = (): void => {
    if (column === null || !m) return
    if (column.trim() !== m.auto.column) auto({ column: column.trim() })
    setColumn(null)
  }
  const saveBudget = (): void => {
    if (budget === null || !m) return
    const n = Number(budget.replace(',', '.').replace(/^\$/, ''))
    if (Number.isFinite(n) && n >= 0.01 && n <= AUTO_BUDGET_MAX && n !== m.auto.budgetUsd) auto({ budgetUsd: n })
    setBudget(null)
  }
  const on = level === 'auto'
  return (
    <Group title="Level" text={LEVELS.find((l) => l.id === level)?.text}>
      <Item label="What it may do">
        <div className="w-[260px]" data-manager-level={level}>
          <Seg<Level> options={LEVELS.map((l) => ({ v: l.id, label: l.label }))} value={level} onChange={(v) => change({ level: v } as Partial<ManagerConfig>)} />
        </div>
      </Item>
      {on &&
        AUTO_SWITCHES.map((x) => (
          <Item key={x.id} label={x.label} text={x.text}>
            <Switch label={x.label} on={!!m?.auto[x.id]} disabled={!m} onChange={(v) => auto({ [x.id]: v })} />
          </Item>
        ))}
      {on && (
        <>
          <Item label="Board column" text="Tickets in this column get a session when LARP knows a folder for them.">
            <input
              value={column ?? m?.auto.column ?? ''}
              maxLength={AUTO_COLUMN_MAX}
              placeholder="e.g. Ready for agent"
              aria-label="Board column Auto starts from"
              data-auto-column=""
              disabled={!m}
              onChange={(e) => setColumn(e.target.value)}
              onBlur={saveColumn}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              className={`${field} w-[200px]`}
            />
          </Item>
          <Item label="Sessions it starts a day">
            <div className="w-[200px]">
              <Seg options={withValue(PER_DAY, m?.auto.startsPerDay)} value={m?.auto.startsPerDay} onChange={(startsPerDay) => auto({ startsPerDay })} />
            </div>
          </Item>
          <Item label="Actions an hour, at most" text="Everything Auto does counts. Past the cap it waits, and proposes what cannot wait.">
            <div className="w-[160px]">
              <Seg options={withValue(PER_HOUR, m?.auto.perHour)} value={m?.auto.perHour} onChange={(perHour) => auto({ perHour })} />
            </div>
          </Item>
          <Item label="Daily budget for its own turns" text="An estimate at API list prices. When its turns reach it, Auto falls back to Suggest until tomorrow and says so once.">
            <label className="flex items-center gap-1 text-[13px] text-fg-3">
              $
              <input
                value={budget ?? (m ? String(m.auto.budgetUsd) : '')}
                inputMode="decimal"
                aria-label="Daily budget for the manager's own turns"
                data-auto-budget=""
                disabled={!m}
                onChange={(e) => setBudget(e.target.value)}
                onBlur={saveBudget}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                className={`${field} w-[80px] tabular-nums`}
              />
            </label>
          </Item>
          <p className="px-3.5 pb-3 text-[11.5px] leading-relaxed text-fg-3">
            Never at any level: answering permission prompts, plan approval or folder trust; merging or pushing; deleting branches or files; anything sent outside LARP; changes to
            its soul or these settings. The Pause button on its row stops every Auto action at once.
          </p>
        </>
      )}
    </Group>
  )
}
