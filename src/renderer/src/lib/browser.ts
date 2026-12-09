// The side panel's browser on the renderer's side: which pages a session has (kept with the rest of its side
// panel), what main last said about each page, and opening links there. The pages themselves are views in
// main; components/side/Browser.tsx places them.
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { type PageState, pageUrl } from '../../../../shared/browser.mts'
import { getPref } from './prefs'
import { getSide, setSide, type SidePage } from './sidepanel'

const states = new Map<string, PageState>()
const subs = new Set<() => void>()
/** Counts state changes, for usePageStates. */
let version = 0
/** Which session a page belongs to, for what main says about a page by its id alone. */
const owners = new Map<string, string>()

const newId = (): string => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

let listening = false
function listen(): void {
  if (listening || !window.pages) return
  listening = true
  window.pages.onState((id, s) => {
    states.set(id, s)
    version++
    for (const f of subs) f()
    // What survives a restart: the address and title it got to.
    const session = owners.get(id)
    if (!session || !s.url || s.url === 'about:blank') return
    const cur = getSide(session).browser.pages.find((p) => p.id === id)
    if (cur && (cur.url !== s.url || cur.title !== s.title))
      setSide(session, (st) => ({
        browser: { ...st.browser, pages: st.browser.pages.map((p) => (p.id === id ? { ...p, url: s.url, title: s.title } : p)) }
      }))
  })
  window.pages.onOpen((id, url) => {
    const session = owners.get(id)
    if (session) openPage(session, url, { fresh: true })
  })
  window.pages.onBlocked((_id, url) => {
    toast(`Not opened: ${url.length > 60 ? `${url.slice(0, 60)}…` : url}`, {
      description: 'The browser opens only http and https pages.'
    })
  })
  window.pages.onDownload((_id, url, name) => {
    toast(`Download not started: ${name || 'file'}`, {
      description: 'The side panel browser does not download files.',
      action: { label: 'Open in your browser', onClick: () => window.pages.external(url) }
    })
  })
  window.pages.onKey((_id, k) => {
    // Replay it for the app's own shortcut handlers, which listen on the window.
    dispatchEvent(new KeyboardEvent('keydown', { code: k.code, key: k.key, ctrlKey: k.ctrl, shiftKey: k.shift, altKey: !!k.alt, bubbles: true, cancelable: true }))
  })
  window.pages.onAddress((id) => dispatchEvent(new CustomEvent('wusel:page-address', { detail: id })))
  // Main closes a removed session's pages itself.
  window.wusel.onRemoved((session) => {
    for (const [id, s] of owners) if (s === session) owners.delete(id)
  })
}

/** What main last said about a page, or null before the page exists. */
export function usePageState(id: string | null): PageState | null {
  listen()
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => (id ? (states.get(id) ?? null) : null)
  )
}

/** What main last said about any page, by its id; re-renders on every change (the web apps' badges). */
export function usePageStates(): (id: string) => PageState | null {
  listen()
  useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => version
  )
  return (id) => states.get(id) ?? null
}

/** Note which session a page is of; the browser tab does it for every page it draws. */
export function ownPage(session: string, id: string): void {
  listen()
  owners.set(id, session)
}

const show = (session: string): void => {
  dispatchEvent(new CustomEvent('wusel:side-show', { detail: session }))
}

/**
 * Open an address in the session's browser and show it. The page that already shows it comes to the front;
 * otherwise a new page that never got an address takes it, or, with `fresh`, a page of its own.
 */
export function openPage(session: string, url: string, opts: { fresh?: boolean } = {}): void {
  listen()
  setSide(session, (s) => {
    const pages = s.browser.pages
    const same = pages.find((p) => p.url === url)
    if (same) return { open: true, tab: 'browser', browser: { pages, active: same.id } }
    const blank = opts.fresh ? undefined : pages.find((p) => p.id === s.browser.active && !p.url)
    const page: SidePage = { id: blank?.id ?? newId(), url, title: '', go: Date.now() }
    owners.set(page.id, session)
    const next = blank ? pages.map((p) => (p.id === blank.id ? page : p)) : [...pages, page]
    return { open: true, tab: 'browser', browser: { pages: next, active: page.id } }
  })
  show(session)
}

/** Load an address in one page (the address bar). */
export function loadPage(session: string, id: string, url: string): void {
  setSide(session, (s) => ({
    browser: { ...s.browser, pages: s.browser.pages.map((p) => (p.id === id ? { ...p, url, go: Date.now() } : p)) }
  }))
}

/** A page with no address yet, shown at once. */
export function newPage(session: string): string {
  const id = newId()
  owners.set(id, session)
  setSide(session, (s) => ({ tab: 'browser', open: true, browser: { pages: [...s.browser.pages, { id, url: '', title: '' }], active: id } }))
  return id
}

export function showPage(session: string, id: string): void {
  setSide(session, (s) => ({ browser: { ...s.browser, active: id } }))
}

/** Close one page; the one next to it shows. The last one closed leaves the start screen. */
export function closePage(session: string, id: string): void {
  window.pages.close(id)
  states.delete(id)
  owners.delete(id)
  setSide(session, (s) => {
    const i = s.browser.pages.findIndex((p) => p.id === id)
    const pages = s.browser.pages.filter((p) => p.id !== id)
    const active = s.browser.active === id ? (pages[Math.min(i, pages.length - 1)]?.id ?? null) : s.browser.active
    return { browser: { pages, active } }
  })
}

/**
 * A link clicked in a session's chat or terminal. Web pages open in the session's browser, or in the person's
 * own browser when Settings says so; Ctrl, Shift, Cmd or the middle button swap the two. Tickets and Confluence
 * pages of the person's trackers keep opening in the app. Returns false when it did not handle the link.
 */
export function openLink(session: string | null | undefined, href: string | undefined, e?: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; button?: number }): boolean {
  const url = pageUrl(href)
  if (!url || !session) return false
  // A held key or the middle button opens the link in the other place than the setting says.
  const flip = !!(e?.ctrlKey || e?.metaKey || e?.shiftKey || e?.button === 1)
  const own = flip !== (getPref('browser.links') === 'system')
  void window.wusel.openInApp(url).then((inApp) => {
    if (inApp) return
    if (own) window.pages.external(url)
    else openPage(session, url)
  })
  return true
}
