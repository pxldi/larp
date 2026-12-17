// Settings → Agents → Session tools: one switch per tool a session can use on itself in Atlas ADE (shared/session-tools.mts).
// A tool turned off is not offered to sessions at all, so it costs them nothing.
import type { DaemonConfig } from '../../../../shared/protocol'
import { SESSION_TOOL_INFO, SESSION_TOOL_NAMES } from '../../../../shared/session-tools.mts'
import { Group, Item, Switch } from './ui'

export function SessionToolSettings({ cfg, change }: { cfg: DaemonConfig | null; change: (c: Partial<DaemonConfig>) => void }) {
  const off = cfg?.toolsOff ?? []
  return (
    <Group
      title="Session tools"
      text="What sessions can change in Atlas ADE about themselves. A tool turned off is not offered to sessions at all. Sessions that run already keep the list they started with."
      className="mt-4"
    >
      {SESSION_TOOL_NAMES.map((n) => (
        <Item key={n} label={SESSION_TOOL_INFO[n].label} text={SESSION_TOOL_INFO[n].text}>
          <Switch
            label={SESSION_TOOL_INFO[n].label}
            on={!off.includes(n)}
            disabled={!cfg}
            onChange={(on) => change({ toolsOff: on ? off.filter((x) => x !== n) : [...off, n] })}
          />
        </Item>
      ))}
    </Group>
  )
}
