// Optional extension panels (src/extensions/<id>/). Each is one line in PANELS; it shows only when main
// started its part (see src/main/extensions.ts), as a tab `@<id>` and an entry in the sidebar. That entry gets a
// switch in Settings → Sidebar and in the setup by itself (lib/nav.mts).
import { type ComponentType, createContext, type ReactNode, useContext, useMemo, useState } from 'react'
import { useBoards } from './board/store'
import { isExtTab } from './lib/layout'

export interface PanelProps {
  /** Show a ticket key in its board's ticket pane. */
  onTicket: (key: string) => void
  /** How many unread items the panel has, for the badge in sidebar and tab. */
  onUnread: (n: number) => void
}

export interface PanelExtension {
  id: string
  label: string
  Icon: ComponentType<{ size?: number }>
  /** One line under its sidebar switch in Settings and the setup. */
  text?: string
  /** Whether its sidebar entry is on for a fresh install; on when left out. */
  nav?: boolean
  Panel: ComponentType<PanelProps>
  /** Stay mounted, hidden, while no tab shows the panel (to keep counting unread). */
  background?: boolean
}

const PANELS: PanelExtension[] = []

/** An extension's tab in the layout: `@<id>`. */
export const extTab = (id: string): string => `@${id}`
/** The panels of the extensions main started. */
export const enabledPanels = (ids: string[]): PanelExtension[] => PANELS.filter((p) => ids.includes(p.id))
/** False for a saved layout's tab whose extension is off now. */
export const keepTab = (tab: string, ids: string[]): boolean => !isExtTab(tab) || enabledPanels(ids).some((p) => extTab(p.id) === tab)

interface Extensions {
  panels: PanelExtension[]
  unread: Record<string, number>
  /** One stable setter per panel. */
  setUnread: Record<string, (n: number) => void>
  /** The panel a tab shows, or null. */
  panelOf: (tab: string | null) => PanelExtension | null
}

const Ctx = createContext<Extensions>({ panels: [], unread: {}, setUnread: {}, panelOf: () => null })
export const useExtensions = (): Extensions => useContext(Ctx)

export function ExtensionsProvider({ ids, children }: { ids: string[]; children: ReactNode }) {
  const panels = useMemo(() => enabledPanels(ids), [ids])
  const [unread, setUnreadAll] = useState<Record<string, number>>({})
  const setUnread = useMemo(
    () =>
      Object.fromEntries(
        panels.map((p) => [p.id, (n: number) => setUnreadAll((u) => (u[p.id] === n ? u : { ...u, [p.id]: n }))])
      ),
    [panels]
  )
  const value = useMemo(
    () => ({ panels, unread, setUnread, panelOf: (tab: string | null) => panels.find((p) => extTab(p.id) === tab) ?? null }),
    [panels, unread, setUnread]
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** A panel as a pane's content. */
export function ExtensionPane({ ext }: { ext: PanelExtension }) {
  const all = useBoards()
  const x = useExtensions()
  return (
    <div className="h-full min-h-0 [&>*]:rounded-none [&>*]:border-0 [&>*]:shadow-none">
      <ext.Panel onTicket={all.select} onUnread={x.setUnread[ext.id]} />
    </div>
  )
}

/** Panels that keep running while no tab shows them, mounted out of sight. */
export function ExtensionOverlays({ shown }: { shown: Set<string> }) {
  const all = useBoards()
  const x = useExtensions()
  return (
    <>
      {x.panels
        .filter((p) => p.background && !shown.has(extTab(p.id)))
        .map((p) => (
          <div key={p.id} className="hidden">
            <p.Panel onTicket={all.select} onUnread={x.setUnread[p.id]} />
          </div>
        ))}
    </>
  )
}
