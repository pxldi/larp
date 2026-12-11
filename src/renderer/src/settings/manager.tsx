// Settings → Manager: the optional session that watches the others (shared/manager.mts). Off, it does not exist and
// costs nothing; the inbox and the stuck marks need no model and work either way.
import { useEffect, useState } from 'react'
import type { DaemonConfig } from '../../../../shared/protocol'
import type { ManagerConfig } from '../../../../shared/manager.mts'
import { ModelMenu, Seg } from '@/components/ComposerMenus'
import { errText, ErrorText } from '../setup/parts'
import { remember, remembered } from '../setup/memo'
import { Group, Item, Switch } from './ui'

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
  const change = (patch: Partial<ManagerConfig>): void => {
    setError(null)
    void window.larp.setConfig({ manager: patch } as unknown as Partial<DaemonConfig>).then(setCfg, (e) => setError(errText(e)))
  }
  return (
    <>
      <Group>
        <Item
          label="Manager session"
          text="One Claude Code session pinned at the top of the sidebar. It hears when sessions finish, wait for you, look stuck or change their PR, and suggests what to do as cards you click. It does nothing on its own."
        >
          <Switch label="Manager session" on={!!m?.on} disabled={!m} onChange={(on) => change({ on })} />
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
      {error && (
        <div className="mt-2">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </>
  )
}
