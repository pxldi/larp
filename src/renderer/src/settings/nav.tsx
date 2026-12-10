// The switches for the sidebar's entries (lib/nav.mts), shared by Settings → Sidebar and the setup's Sidebar step.
// Both live outside the boards' and extensions' providers, so this asks main which boards and panels there are.
// The web apps' switches follow under a heading of their own.
import { Plus } from 'lucide-react'
import { type ComponentType, type ReactNode, useEffect, useState } from 'react'
import { enabledPanels, type PanelExtension } from '../extensions'
import { isAppNav, navExists, navItems, navOn, setNav, useNavOn } from '@/lib/nav.mts'
import { appNav } from '@/lib/webapp-nav.mts'
import { useWebApps } from '@/lib/webapps'
import { useVaultRoot } from '@/lib/vault'
import type { WebApp } from '../../../../shared/webapps.mts'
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
export const navSummary = (f: { boards: number; panels: PanelExtension[]; apps?: WebApp[] }): string[] =>
  navItems(f.panels, appNav(f.apps ?? []))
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
  const apps = useWebApps()
  const isOn = useNavOn()
  // The vault's switch is there once a vault folder is set.
  const vault = !!useVaultRoot()
  const items = navItems(f?.panels ?? [], appNav(apps ?? [])).filter((n) => navExists(n, { vault }))
  const row = (n: (typeof items)[number]) => (
    <Row key={n.id} Icon={n.Icon} label={n.label} text={n.text}>
      <Switch label={n.label} on={isOn(n, { boards: f?.boards ?? 0, vault })} onChange={(v) => setNav(n.id, v)} />
    </Row>
  )
  const own = items.filter((n) => isAppNav(n.id))
  return (
    <>
      <Row Icon={Plus} label="New session" text="Always there, with your sessions under it.">
        <Switch label="New session" on disabled onChange={() => {}} />
      </Row>
      {items.filter((n) => !isAppNav(n.id)).map(row)}
      {own.length > 0 && (
        <>
          <div data-nav-webapps className="px-3.5 pt-3 pb-1.5 text-[11.5px] font-medium text-fg-3">
            Web apps <span className="font-normal text-fg-3/80">· each opens as a tab and keeps its login</span>
          </div>
          {own.map(row)}
        </>
      )}
    </>
  )
}
