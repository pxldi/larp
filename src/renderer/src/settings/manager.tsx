// Settings → Manager: the optional session that watches the others (shared/manager.mts). Off, it does not exist and
// costs nothing; the inbox and the stuck marks need no model and work either way.
import { useEffect, useState } from 'react'
import type { DaemonConfig } from '../../../../shared/protocol'
import { BUDGET_MAX, COLUMN_MAX, MANAGER_ICONS, managerName, NAME_MAX, RULES, type ManagerConfig } from '../../../../shared/manager.mts'
import { useProjects } from '@/lib/projects'
import { MANAGER_ICON } from '@/components/ManagerIcon'
import { ModelMenu, Seg } from '@/components/ComposerMenus'
import { errText, ErrorText } from '../setup/parts'
import { remember, remembered } from '../setup/memo'
import { Group, Item, Switch } from './ui'
import { SoulEditor } from './soul'
import { AutoSettings } from './manager-auto'

const EVERY: { v: number; label: string }[] = [
  { v: 2, label: '2 min' },
  { v: 5, label: '5 min' },
  { v: 15, label: '15 min' },
  { v: 60, label: '1 h' }
]
const STUCK: { v: number; label: string }[] = [
  { v: 0, label: 'Off' },
  { v: 10, label: '10 min' },
  { v: 15, label: '15 min' },
  { v: 30, label: '30 min' }
]
const AWAY: { v: number; label: string }[] = [
  { v: 0, label: 'Off' },
  { v: 10, label: '10 min' },
  { v: 20, label: '20 min' },
  { v: 60, label: '1 h' }
]
const REPEAT: { v: number; label: string }[] = [
  { v: 0, label: 'Off' },
  { v: 3, label: '3' },
  { v: 5, label: '5' }
]

/** The choices, plus the stored value when it is none of them (set in config.json or through the API). */
function withValue(opts: { v: number; label: string }[], v: number | undefined, unit: string): { v: number; label: string }[] {
  if (v === undefined || opts.some((o) => o.v === v)) return opts
  return [...opts, { v, label: `${v}${unit}` }].sort((a, b) => a.v - b.v)
}

export function ManagerSettings() {
  const [cfg, setCfgState] = useState<DaemonConfig | null>(() => remembered<DaemonConfig>('config'))
  const [error, setError] = useState<string | null>(null)
  const setCfg = (c: DaemonConfig): void => setCfgState(remember('config', c))
  useEffect(() => {
    void window.larp.config().then(setCfg, (e) => setError(errText(e)))
  }, [])
  const m = cfg?.manager
  const projects = useProjects()
  const [name, setName] = useState<string | null>(null)
  const [column, setColumn] = useState<string | null>(null)
  const [budget, setBudget] = useState<Record<string, string>>({})
  const saveColumn = (): void => {
    if (column === null || !m) return
    if (column.trim() !== m.ticketColumn) change({ ticketColumn: column.trim() })
    setColumn(null)
  }
  const saveBudget = (id: string): void => {
    const raw = budget[id]
    if (raw === undefined || !m) return
    const n = raw.trim() === '' ? 0 : Number(raw.replace(',', '.'))
    if (Number.isFinite(n) && n >= 0 && n <= BUDGET_MAX && n !== (m.budgets[id] ?? 0)) change({ budgets: { [id]: n } } as unknown as Partial<ManagerConfig>)
    setBudget(({ [id]: _, ...rest }) => rest)
  }
  const saveName = (): void => {
    if (name === null || !m) return
    const n = managerName(name)
    if (n && n !== m.name) change({ name: n })
    setName(null)
  }
  const change = (patch: Partial<ManagerConfig>): void => {
    setError(null)
    void window.larp.setConfig({ manager: patch } as unknown as Partial<DaemonConfig>).then(setCfg, (e) => setError(errText(e)))
  }
  return (
    <>
      <Group>
        <Item
          label="Manager session"
          text="One Claude Code session pinned at the top of the sidebar. It hears when sessions finish, wait for you, look stuck, change their PR or CI, and when board tickets move, and suggests what to do as cards you click. On its own it does only what the rules below allow."
        >
          <Switch label="Manager session" on={!!m?.on} disabled={!m} onChange={(on) => change({ on })} />
        </Item>
        <Item label="Name" text="Shown on its row, its tab and its cards. Renaming its row changes it too.">
          <input
            value={name ?? m?.name ?? ''}
            maxLength={NAME_MAX}
            aria-label="Manager name"
            disabled={!m}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className="h-8 w-[200px] rounded-md border border-line bg-surface-2 px-2.5 text-[13px] text-fg outline-none hover:border-line-strong focus:border-[var(--ring)]"
          />
        </Item>
        <Item label="Icon">
          <div role="radiogroup" aria-label="Manager icon" className="grid grid-cols-6 gap-1">
            {MANAGER_ICONS.map((k) => {
              const Icon = MANAGER_ICON[k]
              const on = m?.icon === k
              return (
                <button
                  key={k}
                  role="radio"
                  aria-checked={on}
                  aria-label={k.replace('-', ' ')}
                  data-icon-choice={k}
                  disabled={!m}
                  onClick={() => change({ icon: k })}
                  className={[
                    'grid size-8 place-items-center rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]',
                    on ? 'bg-fg text-[var(--bg)]' : 'text-fg-2 hover:bg-surface-2 hover:text-fg'
                  ].join(' ')}
                >
                  <Icon size={15} />
                </button>
              )
            })}
          </div>
        </Item>
        <Item label="Model and effort" text="Changes restart the manager once it is idle.">
          {m && <ModelMenu model={m.model} effort={m.effort} onModel={(model) => change({ model })} onEffort={(effort) => change({ effort })} bordered />}
        </Item>
        <Item
          label="Updates at most every"
          text="Changes are collected and sent as one message, only when something changed. With nothing new it gets nothing and costs nothing."
        >
          <div className="w-[260px]">
            <Seg options={withValue(EVERY, m?.everyMin, ' min')} value={m?.everyMin} onChange={(everyMin) => change({ everyMin })} />
          </div>
        </Item>
      </Group>
      <AutoSettings m={m} change={change} />
      <SoulEditor />
      <Group title="Stuck sessions" text="Marked on their row, without a model; the manager hears of them too.">
        <Item label="Working with nothing new for" text="No new message or tool result in its conversation while it works.">
          <div className="w-[260px]">
            <Seg options={withValue(STUCK, m?.stuckMin, ' min')} value={m?.stuckMin} onChange={(stuckMin) => change({ stuckMin })} />
          </div>
        </Item>
        <Item label="The same error in a row" text="A tool that fails with the same error this many times.">
          <div className="w-[180px]">
            <Seg options={withValue(REPEAT, m?.errorRepeat, '')} value={m?.errorRepeat} onChange={(errorRepeat) => change({ errorRepeat })} />
          </div>
        </Item>
      </Group>
      <p className="mt-3 text-[11.5px] leading-relaxed text-fg-3">A session whose context is over 90 % full is marked as well.</p>
      <Group title="Rules" text="What it may do without a card, each logged in its tab with Undo where possible. All off until you turn them on. No rule answers a prompt or a question, merges, pushes or deletes.">
        {RULES.map((r) => (
          <Item key={r.id} label={r.label} text={r.text}>
            <Switch label={r.label} on={!!m?.rules[r.id]} disabled={!m} onChange={(on) => change({ rules: { [r.id]: on } } as unknown as Partial<ManagerConfig>)} />
          </Item>
        ))}
        <Item label="Board column" text="A ticket moved into this column starts a session, when LARP knows a folder for it.">
          <input
            value={column ?? m?.ticketColumn ?? ''}
            maxLength={COLUMN_MAX}
            placeholder="e.g. Ready for agent"
            aria-label="Board column for new sessions"
            disabled={!m}
            onChange={(e) => setColumn(e.target.value)}
            onBlur={saveColumn}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className="h-8 w-[200px] rounded-md border border-line bg-surface-2 px-2.5 text-[13px] text-fg outline-none placeholder:text-fg-3 hover:border-line-strong focus:border-[var(--ring)]"
          />
        </Item>
      </Group>
      <Group title="Daily">
        <Item label="Open Daily on the first start of the day" text="Yesterday and today on one page. Its Daily button and the palette open it any time.">
          <Switch label="Open Daily on the first start of the day" on={!!m?.dailyOnStart} disabled={!m} onChange={(dailyOnStart) => change({ dailyOnStart })} />
        </Item>
      </Group>
      <Group title="While you were away">
        <Item label="Brief me when I come back after" text="Window in the background or screen locked this long, and something happened: a short brief at the top of its row. Nothing happened: no turn.">
          <div className="w-[260px]">
            <Seg options={withValue(AWAY, m?.awayMin, ' min')} value={m?.awayMin} onChange={(awayMin) => change({ awayMin })} />
          </div>
        </Item>
      </Group>
      {projects.length > 0 && (
        <Group title="Daily budget" text="An estimate from the transcripts' token counts at API list prices. Passing it is news for the manager, once a day.">
          {projects.map((p) => (
            <Item key={p.id} label={p.name}>
              <label className="flex items-center gap-1 text-[13px] text-fg-3">
                $
                <input
                  value={budget[p.id] ?? (m?.budgets[p.id] ? String(m.budgets[p.id]) : '')}
                  inputMode="decimal"
                  placeholder="none"
                  aria-label={`Daily budget for ${p.name}`}
                  data-budget={p.id}
                  disabled={!m}
                  onChange={(e) => setBudget((b) => ({ ...b, [p.id]: e.target.value }))}
                  onBlur={() => saveBudget(p.id)}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  className="h-8 w-[80px] rounded-md border border-line bg-surface-2 px-2.5 text-[13px] text-fg tabular-nums outline-none placeholder:text-fg-3 hover:border-line-strong focus:border-[var(--ring)]"
                />
              </label>
            </Item>
          ))}
        </Group>
      )}
      {error && (
        <div className="mt-2">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </>
  )
}
