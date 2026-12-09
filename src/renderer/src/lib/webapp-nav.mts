// The pinned web apps as the sidebar's switchable entries (lib/nav.mts) and their icons. Free of React state, so
// the tests can load it.
import { CalendarDays, Globe, ListChecks, Mail, MessagesSquare, NotebookPen, Star, Video } from 'lucide-react'
import type { ComponentType } from 'react'
import type { AppIcon, WebApp } from '../../../../shared/webapps.mts'
import type { NavPanel } from './nav.mts'

export const APP_ICON: Record<AppIcon, ComponentType<{ size?: number; className?: string }>> = {
  mail: Mail,
  calendar: CalendarDays,
  chat: MessagesSquare,
  globe: Globe,
  video: Video,
  notes: NotebookPen,
  tasks: ListChecks,
  star: Star
}

/** The nav entry id of an app: `app:<id>`. */
export const appNavId = (id: string): string => `app:${id}`

/** One entry per web app, off until switched on; its line under the switch is the app's address. */
export const appNav = (apps: WebApp[]): NavPanel[] =>
  apps.map((a) => ({ id: appNavId(a.id), label: a.name, Icon: APP_ICON[a.icon] ?? Globe, text: shortUrl(a.url), nav: false }))

/** An address without its scheme and a trailing slash, for the lines under an app's name. */
export function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '')
}
