// The switches for the sidebar's entries (lib/nav.mts), shared by Settings → Sidebar and the setup's Sidebar step.
// Both live outside the boards' and extensions' providers, so this asks main which boards and panels there are.
import { Plus } from 'lucide-react'
import { type ComponentType, type ReactNode, useEffect, useState } from 'react'
import { enabledPanels, type PanelExtension } from '../extensions'
import { navItems, navOn, setNav, useNavOn } from '@/lib/nav.mts'
import { Switch } from './ui'

/** How many boards are set up and which extension panels run; null until main answers. */
export function useNavFacts(): { boards: number; panels: PanelExtension[] } | null {
  const [f, setF] = useState<{ boards: number; panels: PanelExtension[] } | null>(null)
  useEffect(() => {
    let alive = true
    void Promise.all([
      window.board.trackers().then((l) => l.trackers.length, () => 0),
      window.ext.list().then(enabledPanels, () => [])
    ]).then(([boards, panels]) => alive && setF({ boards, panels }))
    return () => {
      alive = false
    }
  }, [])
  return f
}

/** The labels of the entries that are on, for the setup's summary. */
export const navSummary = (f: { boards: number; panels: PanelExtension[] }): string[] =>
  navItems(f.panels)
    .filter((n) => navOn(n, f))
    .map((n) => n.label)

function Row({ Icon, label, text, children }: { Icon: ComponentType<{ size?: number }>; label: string; text: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5">
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg-2">
        <Icon size={14} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-fg">{label}</div>
        <div className="mt-0.5 text-[11.5px] leading-relaxed text-fg-3">{text}</div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

/** "New session" first, always on; then a switch per entry. Rows only: Settings puts them in a Group. */
export function NavSwitches() {
  const f = useNavFacts()
  const isOn = useNavOn()
  return (
    <>
      <Row Icon={Plus} label="New session" text="Always there, with your sessions under it.">
        <Switch label="New session" on disabled onChange={() => {}} />
      </Row>
      {navItems(f?.panels ?? []).map((n) => (
        <Row key={n.id} Icon={n.Icon} label={n.label} text={n.text}>
          <Switch label={n.label} on={isOn(n, f ?? { boards: 0 })} onChange={(v) => setNav(n.id, v)} />
        </Row>
      ))}
    </>
  )
}
