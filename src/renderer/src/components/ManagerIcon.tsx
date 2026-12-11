// The manager's icon (Settings → Manager): the lucide icon the user picked, with its session's status as a dot.
import { Anchor, Binoculars, Bird, Bot, Brain, Compass, Crown, Feather, Radar, Rocket, Telescope, TowerControl, type LucideIcon } from 'lucide-react'
import type { Session } from '../../../../shared/protocol'
import type { ManagerIcon } from '../../../../shared/manager.mts'
import { groupOf } from '@/lib/session'
import { StatusIcon } from './StatusIcon'

export const MANAGER_ICON: Record<ManagerIcon, LucideIcon> = {
  compass: Compass,
  radar: Radar,
  telescope: Telescope,
  binoculars: Binoculars,
  'tower-control': TowerControl,
  crown: Crown,
  bot: Bot,
  brain: Brain,
  bird: Bird,
  feather: Feather,
  rocket: Rocket,
  anchor: Anchor
}

export const managerIcon = (s: Pick<Session, 'managerIcon'>): LucideIcon => MANAGER_ICON[s.managerIcon as ManagerIcon] ?? Compass

/** The icon, and the status in its corner (where the rows show a status icon alone). */
export function ManagerGlyph({ s, size = 14 }: { s: Session; size?: number }) {
  const Icon = managerIcon(s)
  return (
    <span data-manager-icon={s.managerIcon ?? 'compass'} className="relative inline-flex shrink-0 text-fg-3">
      <Icon size={size} />
      <span className="absolute -right-1 -bottom-1">
        <StatusIcon group={groupOf(s)} size={Math.max(7, Math.round(size * 0.57))} />
      </span>
    </span>
  )
}
