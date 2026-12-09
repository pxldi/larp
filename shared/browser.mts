// The side panel's browser as data: what an address typed into its bar means, which pages it may load, and the
// dev server addresses a session printed. Pure, so node --test runs it; main enforces the rules and the
// renderer uses the same ones to draw the bar. No node: imports.

/** The hosts a dev server listens on. `0.0.0.0` is how servers say "every address"; it opens as localhost. */
export function isLoopback(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '0.0.0.0' || /^127(\.\d{1,3}){3}$/.test(h)
}

/**
 * Whether the browser may load a page: http and https only. file:, data:, javascript:, the app's own adfile:
 * and every other scheme stay out, so a page can never read the disk or reach the app. Credentials in the
 * address (`http://user:pass@host`) are refused too; they hide the real host from the person reading the bar.
 */
export function allowedUrl(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname && !u.username && !u.password
}

/** `about:blank` is what a new window starts on before it navigates; it is allowed but never shown. */
export const isBlank = (url: string): boolean => url === 'about:blank'

/**
 * Whether a frame may navigate to `url`. The page itself loads only http(s). A frame inside it may also hold
 * what the page made itself (`srcdoc`, a blob, a data: document), never anything from the disk or the app.
 */
export function frameAllowed(url: string, main: boolean): boolean {
  if (allowedUrl(url) || isBlank(url)) return true
  return !main && (url === 'about:srcdoc' || /^(blob:https?:\/\/|data:)/i.test(url))
}

/**
 * What to load for the text typed into the address bar, or null when it is not an address. Without a scheme,
 * a loopback host or an IP address gets http and every other host gets https. Text with
 * a space or without a dot, a port or a slash is a search, and the browser has no search engine, so it is null.
 */
export function addressToUrl(input: string): string | null {
  const t = input.trim()
  if (!t || /\s/.test(t)) return null
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(t)
  // `localhost:5173` reads as a scheme to URL; a number after the colon makes it a port.
  if (scheme && !/^[a-z][a-z0-9+.-]*:\d/i.test(t)) {
    if (!/^https?:\/\//i.test(t)) return null
    return tidy(t)
  }
  const host = t.split(/[/?#]/)[0].replace(/:\d+$/, '')
  if (!host) return null
  // Dev servers and machines on the network rarely have certificates.
  if (isLoopback(host) || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return tidy(`http://${t}`)
  if (!host.includes('.') && !/:\d+/.test(t.split(/[/?#]/)[0])) return null
  return tidy(`https://${t}`)
}

/** Parse, refuse what the browser does not load, and open 0.0.0.0 as localhost (Chromium blocks 0.0.0.0). */
function tidy(raw: string): string | null {
  if (!allowedUrl(raw)) return null
  const u = new URL(raw)
  if (u.hostname === '0.0.0.0') u.hostname = 'localhost'
  return u.href
}

/** A link of the chat or the terminal that opens in the browser: any http(s) page, 0.0.0.0 made localhost. */
export const pageUrl = (href: string | undefined | null): string | null => (href ? tidy(href) : null)

/** What the bar shows for a page: the address without a trailing slash on a bare host. */
export function shownUrl(url: string): string {
  if (!url || isBlank(url)) return ''
  try {
    const u = new URL(url)
    return u.pathname === '/' && !u.search && !u.hash ? `${u.protocol}//${u.host}` : u.href
  } catch {
    return url
  }
}

/** The label of a page in the browser's own tab strip: its title, or its host while it has none. */
export function pageLabel(url: string, title: string | null | undefined): string {
  if (title && title.trim()) return title.trim()
  if (!url || isBlank(url)) return 'New page'
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[a-z0-9-]+\.localhost)(?::\d{1,5})?(?:\/[^\s"'`<>)\]]*)?/gi

/**
 * The dev server addresses in text a session printed ("Local: http://localhost:5173/"), newest last, each
 * once. Colour codes are stripped first; punctuation that ends a sentence is not part of the address.
 */
export function localUrls(text: string): string[] {
  // eslint-disable-next-line no-control-regex
  const plain = text.replace(/\x1b\[[0-9;]*m/g, '')
  const seen = new Map<string, number>()
  let i = 0
  for (const m of plain.matchAll(LOCAL_URL)) {
    const url = pageUrl(m[0].replace(/[.,;:!?]+$/, ''))
    if (!url) continue
    seen.delete(url)
    seen.set(url, i++)
  }
  return [...seen.keys()]
}

/**
 * Printed text cut around its dev server addresses, for output that shows them as links: plain strings and
 * `{ url, text }` parts, where `text` is the address as printed and `url` what opens.
 */
export function splitLocal(text: string): (string | { url: string; text: string })[] {
  const out: (string | { url: string; text: string })[] = []
  let at = 0
  for (const m of text.matchAll(LOCAL_URL)) {
    const raw = m[0].replace(/[.,;:!?]+$/, '')
    const url = pageUrl(raw)
    if (!url) continue
    if (m.index > at) out.push(text.slice(at, m.index))
    out.push({ url, text: raw })
    at = m.index + raw.length
  }
  if (at < text.length) out.push(text.slice(at))
  return out
}

/** A rectangle in the window, in CSS pixels of the app's page. */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Whether two rectangles share any area; a shared edge does not count. */
export const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/**
 * Where the page goes in the window: the placeholder's CSS rectangle scaled by the app's zoom, since the
 * window lays views out in its own pixels while the app's page is zoomed. Rounded outwards by at most a pixel.
 */
export function viewBounds(r: Rect, zoom: number): Rect {
  const x = Math.round(r.x * zoom)
  const y = Math.round(r.y * zoom)
  return { x, y, width: Math.max(0, Math.round((r.x + r.width) * zoom) - x), height: Math.max(0, Math.round((r.y + r.height) * zoom) - y) }
}

/** What the renderer draws around a page: its address bar, buttons and the loading line. */
export interface PageState {
  url: string
  title: string
  loading: boolean
  back: boolean
  forward: boolean
  /** Why the last load failed, while the page shows nothing; null once a load succeeds. */
  error: { code: number; text: string; url: string } | null
}

export type PageNav = 'back' | 'forward' | 'reload' | 'stop'

/** The side panel's browser, as the preload hands it to the renderer (`window.pages`). */
export interface PagesApi {
  /**
   * Show a page over a rectangle of the app's page (CSS pixels), creating it with `url` on first show.
   * `owner` names the placeholder, so a hide from an older one is ignored. `bg` shows until the page paints.
   */
  show(id: string, session: string, url: string | null, rect: Rect, owner: string, bg: string): void
  bounds(id: string, rect: Rect): void
  hide(id: string, owner: string): void
  /** Hide the page for something of the app drawn over it; resolves to a picture of it to show meanwhile. */
  cover(id: string): Promise<string | null>
  load(id: string, url: string): void
  go(id: string, how: PageNav): void
  focus(id: string): void
  close(id: string): void
  closeSession(session: string): void
  state(id: string): Promise<PageState | null>
  /** Open in the person's own browser. */
  external(url: string): void
  onState(cb: (id: string, s: PageState) => void): () => void
  /** The page asked for a new window: open `url` as a page of its own. */
  onOpen(cb: (id: string, url: string) => void): () => void
  /** The page tried an address the browser does not load. */
  onBlocked(cb: (id: string, url: string) => void): () => void
  onDownload(cb: (id: string, url: string, name: string) => void): () => void
  /** Ctrl+L in the page: focus the address bar. */
  onAddress(cb: (id: string) => void): () => void
  /** An app shortcut typed while the page had the keyboard. */
  onKey(cb: (id: string, k: { code: string; key: string; ctrl: boolean; shift: boolean; alt?: boolean }) => void): () => void
}
