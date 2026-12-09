// Pinned web apps: web pages (a mail client, a chat, a calendar) that open as a tab of their own and keep their
// login across restarts. Main keeps the list in app.json and enforces what is here; the renderer draws the list
// and the badges with the same functions. Pure, so node --test runs it. No node: imports.
import { allowedUrl } from './browser.mts'
import { APP_ID } from './brand.mts'

/** The icons an app can have; the renderer maps each to a lucide icon. A fixed set, so no page content loads in the app's own session. */
export const APP_ICONS = ['mail', 'calendar', 'chat', 'globe', 'video', 'notes', 'tasks', 'star'] as const
export type AppIcon = (typeof APP_ICONS)[number]

export interface WebApp {
  /** `outlook-mail` for a preset, a slug of the name for one of the person's own. */
  id: string
  name: string
  /** What the tab loads first. */
  url: string
  icon: AppIcon
  /**
   * Hosts besides the URL's own where the tab may go, for logins on another host (`login.example.com`). `*.example.com`
   * means every host under example.com. Navigation anywhere else leaves the tab.
   */
  hosts: string[]
  /** Whether the page may show desktop notifications. */
  notify: boolean
  /** A built-in app: its URL and hosts come from here, and it cannot be removed. */
  preset: boolean
  /** Apps of one group share their storage, and so one login. Null: the app's storage is its own. */
  group: string | null
}

/**
 * Where a Microsoft work login goes, from Microsoft's endpoint list (Microsoft 365 Common, ID 56): Entra ID's sign-in
 * pages and seamless SSO. login.live.com is the personal account page that the account picker can hop to.
 */
export const MICROSOFT_LOGIN = [
  'login.microsoftonline.com',
  'login.microsoft.com',
  'login.live.com',
  'device.login.microsoftonline.com',
  'autologon.microsoftazuread-sso.com'
]
/** Outlook on the web (Exchange Online, ID 1), old and new domain. */
const OUTLOOK = ['outlook.office.com', 'outlook.office365.com', 'outlook.cloud.microsoft']
/** Teams on the web (ID 12), old and new domain. */
const TEAMS = ['teams.microsoft.com', 'teams.cloud.microsoft']

const preset = (id: string, name: string, url: string, icon: AppIcon, hosts: string[]): WebApp => ({
  id,
  name,
  url,
  icon,
  hosts: [...hosts, ...MICROSOFT_LOGIN],
  notify: false,
  preset: true,
  // One Microsoft login for all three: the sign-in cookies on login.microsoftonline.com serve Outlook and Teams.
  group: 'microsoft'
})

export const PRESETS: WebApp[] = [
  preset('outlook-mail', 'Outlook Mail', 'https://outlook.office.com/mail/', 'mail', OUTLOOK),
  preset('outlook-calendar', 'Outlook Calendar', 'https://outlook.office.com/calendar/', 'calendar', OUTLOOK),
  preset('teams', 'Teams', 'https://teams.microsoft.com/v2/', 'chat', TEAMS)
]

/** The Electron partition an app's pages live in: persistent, apart from the app's own and the browser panel's. */
export const appPartition = (app: Pick<WebApp, 'id' | 'group'>): string => `persist:${APP_ID}-app-${app.group ?? app.id}`

/** The page id of an app's tab in main's page list. */
export const appPageId = (id: string): string => `app:${id}`
export const isAppPage = (pageId: string): boolean => pageId.startsWith('app:')
export const appOfPage = (pageId: string): string => pageId.slice('app:'.length)

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** Every host the app's tab may show: its URL's host and its other hosts. */
export const appHosts = (app: Pick<WebApp, 'url' | 'hosts'>): string[] => {
  const h = hostOf(app.url)
  return h ? [h, ...app.hosts] : [...app.hosts]
}

/** Whether `url` is an http(s) page on one of `hosts` (`*.example.com` takes every host under example.com). */
export function hostAllowed(url: string, hosts: string[]): boolean {
  if (!allowedUrl(url)) return false
  const h = hostOf(url)
  if (!h) return false
  return hosts.some((e) => {
    const x = e.toLowerCase()
    return x.startsWith('*.') ? h.endsWith(x.slice(1)) : h === x
  })
}

/**
 * The app whose own page `url` is, for a link that leaves another app: an Outlook link to a Teams meeting opens in
 * Teams. Only the host of each app's URL counts, never its login hosts; of two apps on one host the one whose
 * path starts the link wins.
 */
export function appFor(url: string, apps: WebApp[], except: string | null = null): WebApp | null {
  if (!allowedUrl(url)) return null
  const u = new URL(url)
  const same = apps.filter((a) => a.id !== except && hostOf(a.url) === u.hostname.toLowerCase())
  return same.find((a) => u.pathname.startsWith(new URL(a.url).pathname)) ?? same[0] ?? null
}

/**
 * The unread count a page puts in its title: "(3) Mail - Outlook", "Teams (2)", "(99+) Chat". Only at the start or
 * the end, so "Meeting (1 of 2)" and a year in brackets in the middle do not count. 0 without one.
 */
export function titleCount(title: string | null | undefined): number {
  const t = title ?? ''
  const m = /^\s*\((\d{1,5})\+?\)/.exec(t) ?? /\((\d{1,5})\+?\)\s*$/.exec(t)
  return m ? Number(m[1]) : 0
}

/** The number on an app's sidebar entry and tab: none while Settings → Web apps → Unread badges is off. */
export const appBadge = (title: string | null | undefined, on: boolean): number => (on ? titleCount(title) : 0)

const HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/

/** Other hosts as typed (commas, spaces or lines between them), lower case, each once; null when one is not a host. */
export function parseHosts(text: string): string[] | null {
  const list = [...new Set(text.split(/[\s,]+/).map((h) => h.trim().toLowerCase()).filter(Boolean))]
  return list.every((h) => HOST.test(h) && h !== '*.') ? list : null
}

/** Why a draft of one's own app cannot be saved, or null when it can. */
export function draftError(d: { name: string; url: string; hosts: string }): string | null {
  if (!d.name.trim()) return 'Give it a name.'
  if (d.name.trim().length > 40) return 'Use a shorter name.'
  if (!allowedUrl(d.url.trim())) return 'The address must start with https:// or http://.'
  if (parseHosts(d.hosts) === null) return 'Other hosts are host names, like login.example.com or *.example.com.'
  return null
}

/** Group names: no app of one's own may have one as its id, or it would share that group's storage. */
const GROUPS = new Set(PRESETS.map((p) => p.group).filter((g): g is string => !!g))

/** An id for a new app of one's own: its name as a slug, with a number when another app or a group has it. */
export function newAppId(name: string, taken: string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'app'
  let id = base
  for (let i = 2; taken.includes(id) || GROUPS.has(id); i++) id = `${base}-${i}`
  return id
}

/** The hosts the person added to an app, without a preset's own. */
export const extraHosts = (app: WebApp): string[] => {
  const p = PRESETS.find((x) => x.id === app.id && app.preset)
  return p ? app.hosts.filter((h) => !p.hosts.includes(h)) : app.hosts
}

const storedHosts = (a: Partial<WebApp> | undefined): string[] | null =>
  Array.isArray(a?.hosts) ? parseHosts(a.hosts.filter((h) => typeof h === 'string').join(' ')) : []

/**
 * The list as stored, made safe: the presets first, as this file defines them, with the stored notification
 * choice and any hosts the person added (a company's own login page); then the person's own apps that are
 * valid. Anything else in the file is dropped.
 */
export function normalizeApps(raw: unknown): WebApp[] {
  const list = Array.isArray(raw) ? (raw as Partial<WebApp>[]) : []
  const stored = new Map(list.filter((a) => a && typeof a.id === 'string').map((a) => [a.id as string, a]))
  const out = PRESETS.map((p) => {
    const extra = (storedHosts(stored.get(p.id)) ?? []).filter((h) => !p.hosts.includes(h))
    return { ...p, hosts: [...p.hosts, ...extra], notify: stored.get(p.id)?.notify === true }
  })
  const ids = new Set([...out.map((a) => a.id), ...GROUPS])
  for (const a of list) {
    if (!a || typeof a.id !== 'string' || ids.has(a.id) || !/^[a-z0-9-]{1,40}$/.test(a.id)) continue
    if (typeof a.name !== 'string' || typeof a.url !== 'string') continue
    const hosts = storedHosts(a)
    if (draftError({ name: a.name, url: a.url, hosts: '' }) || !hosts) continue
    ids.add(a.id)
    out.push({
      id: a.id,
      name: a.name.trim(),
      url: new URL(a.url.trim()).href,
      icon: APP_ICONS.includes(a.icon as AppIcon) ? (a.icon as AppIcon) : 'globe',
      hosts,
      notify: a.notify === true,
      preset: false,
      group: null
    })
  }
  return out
}

/** The web apps, as the preload hands them to the renderer (`window.webapps`). */
export interface WebAppsApi {
  list(): Promise<WebApp[]>
  /** Store the list; main makes it safe (normalizeApps) and answers with what it kept. */
  save(apps: WebApp[]): Promise<WebApp[]>
  /** Load an app's page in the background (for its badge) without showing it. `bg` shows until it paints. */
  warm(id: string, bg: string): void
  onChanged(cb: (apps: WebApp[]) => void): () => void
  /** A link in one app belongs to another: show that app's tab. */
  onShow(cb: (id: string) => void): () => void
}
