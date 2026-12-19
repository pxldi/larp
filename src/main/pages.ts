// The side panel's browser: web pages in WebContentsViews laid over the app's window where the renderer keeps
// a placeholder. The browser's pages live in one partition of their own, apart from the app's session, with no
// preload, no node and a sandboxed renderer. Pages get no permissions, load only http(s), and download nothing.
import { app, BrowserWindow, clipboard, Menu, type MenuItemConstructorOptions, session, type Session as WebSession, type WebContents, WebContentsView } from 'electron'
import { allowedUrl, frameAllowed, isBlank, type PageNav, type PageState, type Rect, viewBounds } from '../../shared/browser.mts'
import { openBrowser } from './browser'
import { APP_ID } from '../../shared/brand.mts'

/** Logins to dev servers and sites survive restarts here, and never mix with the app's own storage. */
export const PARTITION = `persist:${APP_ID}-browser`

interface Page {
  id: string
  session: string
  view: WebContentsView
  /** The placeholder that showed it last; a hide from an older one (a docked copy after a pop-out) is ignored. */
  owner: string | null
  /** Counts shows and covers, so a snapshot that finishes after the page was shown again does not hide it. */
  gen: number
  rect: Rect | null
  error: PageState['error']
}

const pages = new Map<string, Page>()
let webSession: WebSession | null = null
const pageOf = (wc: WebContents | null): Page | undefined =>
  wc ? [...pages.values()].find((x) => x.view.webContents === wc) : undefined

/** Copying from a page (a docs site's copy button) needs a click. */
const permitted = (perm: string): boolean => perm === 'clipboard-sanitized-write'

/**
 * App shortcuts that must work while a page has the keyboard (the page's own webContents gets them, the app's
 * page never does): the side panel views, the palette, a new session, Settings, and the tab keys (Ctrl+PageUp/Down
 * with or without Shift, Alt+Shift+arrows). Sent to the renderer to replay. Ctrl+Q and the zoom keys go to main's
 * own handler instead.
 */
const FORWARD = (i: Electron.Input): boolean =>
  (i.control && !i.alt && !i.meta && (i.code === 'PageUp' || i.code === 'PageDown')) ||
  (i.alt && i.shift && !i.control && !i.meta && i.code.startsWith('Arrow')) ||
  (i.control && !i.alt && !i.meta && (i.shift ? ['KeyD', 'KeyB', 'KeyF', 'KeyW'].includes(i.code) : ['Backquote', 'KeyK', 'KeyN', 'Comma'].includes(i.code)))

function ses(): WebSession {
  if (webSession) return webSession
  const s = session.fromPartition(PARTITION)
  s.setPermissionRequestHandler((_wc, perm, cb) => cb(permitted(perm)))
  s.setPermissionCheckHandler((_wc, perm) => permitted(perm))
  s.setDevicePermissionHandler(() => false)
  s.setDisplayMediaRequestHandler((_req, cb) => cb({}))
  s.on('select-hid-device', (e, _d, cb) => {
    e.preventDefault()
    cb(null)
  })
  s.on('select-serial-port', (e, _p, _wc, cb) => {
    e.preventDefault()
    cb('')
  })
  s.on('select-usb-device', (e, _d, cb) => {
    e.preventDefault()
    cb()
  })
  s.on('will-download', (e, item, wc) => {
    e.preventDefault()
    const p = pageOf(wc ?? null)
    if (p) notify(p, 'page:download', item.getURL(), item.getFilename())
  })
  // Sites that turn Electron away see the Chrome it is built on.
  const own = new RegExp(`\\s(?:[^\\s/]+/${app.getVersion().replace(/\./g, '\\.')}|Electron/\\S+)(?=\\s|$)`, 'g')
  s.setUserAgent(s.getUserAgent().replace(own, ''))
  webSession = s
  return s
}

let win: () => BrowserWindow | null = () => null
let appKey: (i: Electron.Input) => boolean = () => false
const notify = (p: Page, channel: string, ...args: unknown[]): void => {
  const w = win()
  if (w && !w.isDestroyed()) w.webContents.send(channel, p.id, ...args)
}

function state(p: Page): PageState {
  const wc = p.view.webContents
  return {
    url: wc.getURL(),
    title: wc.getTitle(),
    loading: wc.isLoading(),
    back: wc.navigationHistory.canGoBack(),
    forward: wc.navigationHistory.canGoForward(),
    error: p.error
  }
}

const push = (p: Page): void => notify(p, 'page:state', state(p))

function create(id: string, sessionId: string, bg: string): Page {
  const view = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      session: ses(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      spellcheck: false,
      safeDialogs: true,
      navigateOnDragDrop: false,
      // A side panel page loads also when nobody is in it (a session's open_view, a link in a chat): the load
      // must not take the keyboard from the composer. The address bar gives the page the focus itself.
      focusOnNavigation: false
    }
  })
  view.setBackgroundColor(bg)
  view.setVisible(false)
  const p: Page = { id, session: sessionId, view, owner: null, gen: 0, rect: null, error: null }
  const wc = view.webContents

  // Only web pages: no file:, the app's adfile:, chrome: or any other scheme, in any frame. Frames inside a
  // page may also show what the page made itself (srcdoc, blob:, data:).
  const guard = (e: { preventDefault: () => void }, url: string, main: boolean): void => {
    if (frameAllowed(url, main)) return
    e.preventDefault()
    if (main) notify(p, 'page:blocked', url)
  }
  wc.on('will-frame-navigate', (e) => guard(e, e.url, e.isMainFrame))
  wc.on('will-redirect', (e) => guard(e, e.url, e.isMainFrame))
  wc.on('will-attach-webview', (e) => e.preventDefault())
  // A link to a new window opens as a page of its own in the panel; nothing gets a window.
  wc.setWindowOpenHandler(({ url }) => {
    if (allowedUrl(url)) notify(p, 'page:open', url)
    else if (!isBlank(url)) notify(p, 'page:blocked', url)
    return { action: 'deny' }
  })

  for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated'] as const)
    wc.on(ev as 'did-start-loading', () => push(p))
  wc.on('did-start-navigation', (e) => {
    if (!e.isMainFrame || e.isSameDocument || !p.error) return
    p.error = null
    push(p)
  })
  wc.on('did-fail-load', (_e, code, text, url, main) => {
    // -3 is a load the person (or a new navigation) stopped.
    if (!main || code === -3) return
    p.error = { code, text, url }
    push(p)
  })
  wc.on('render-process-gone', (_e, d) => {
    p.error = { code: 0, text: `The page stopped (${d.reason})`, url: wc.getURL() }
    push(p)
  })
  wc.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return
    const nav =
      (i.control && i.code === 'KeyR') || i.code === 'F5'
        ? 'reload'
        : i.alt && !i.shift && i.code === 'ArrowLeft'
          ? 'back'
          : i.alt && !i.shift && i.code === 'ArrowRight'
            ? 'forward'
            : null
    if (nav) {
      e.preventDefault()
      go(p, nav)
    } else if (i.control && !i.shift && i.code === 'KeyL') {
      e.preventDefault()
      win()?.webContents.focus()
      notify(p, 'page:address')
    } else if (appKey(i)) {
      e.preventDefault()
    } else if (FORWARD(i)) {
      e.preventDefault()
      win()?.webContents.focus()
      notify(p, 'page:key', { code: i.code, key: i.key, ctrl: i.control, shift: i.shift, alt: i.alt })
    }
  })
  wc.on('context-menu', (_e, m) => {
    const items: MenuItemConstructorOptions[] = []
    if (m.linkURL && allowedUrl(m.linkURL))
      items.push(
        { label: 'Open link in a new page', click: () => notify(p, 'page:open', m.linkURL) },
        { label: 'Open link in your browser', click: () => void openBrowser(m.linkURL).catch(() => {}) },
        { label: 'Copy link address', click: () => clipboard.writeText(m.linkURL) },
        { type: 'separator' }
      )
    if (m.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' })
    else if (m.selectionText) items.push({ role: 'copy' }, { type: 'separator' })
    items.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => go(p, 'back') },
      { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => go(p, 'forward') },
      { label: 'Reload', click: () => go(p, 'reload') },
      { type: 'separator' },
      { label: 'Inspect', click: () => wc.inspectElement(m.x, m.y) }
    )
    Menu.buildFromTemplate(items).popup()
  })
  pages.set(id, p)
  return p
}

function go(p: Page, how: PageNav): void {
  const wc = p.view.webContents
  if (how === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
  else if (how === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward()
  else if (how === 'stop') wc.stop()
  else if (how === 'reload') {
    // A page that failed to load reloads its address, not the error.
    const failed = p.error?.url
    if (failed && allowedUrl(failed)) void wc.loadURL(failed).catch(() => {})
    else wc.reload()
  }
}

function load(p: Page, url: string): void {
  if (!allowedUrl(url)) return notify(p, 'page:blocked', url)
  // A failed load rejects; did-fail-load already told the renderer.
  void p.view.webContents.loadURL(url).catch(() => {})
}

function place(p: Page, rect: Rect): void {
  const w = win()
  if (!w) return
  p.rect = rect
  p.view.setBounds(viewBounds(rect, w.webContents.getZoomFactor()))
}

function close(p: Page): void {
  pages.delete(p.id)
  win()?.contentView.removeChildView(p.view)
  if (!p.view.webContents.isDestroyed()) p.view.webContents.close()
}

/** A session went away: its pages close. */
export function closePagesOf(sessionId: string): void {
  for (const p of [...pages.values()]) if (p.session === sessionId) close(p)
}

/** Hide every page: the app's page reloaded, and the renderer that placed them is gone. */
export function hideAllPages(): void {
  for (const p of pages.values()) {
    p.owner = null
    p.view.setVisible(false)
  }
}

export function setupPages(
  getWin: () => BrowserWindow | null,
  keys: (i: Electron.Input) => boolean,
  handle: (channel: string, f: (...args: never[]) => unknown) => void,
  on: (channel: string, f: (...args: never[]) => void) => void
): void {
  win = getWin
  appKey = keys
  /**
   * Show a page at a rectangle of the app's page (CSS pixels), creating it on first show with `url`. Showing
   * puts it on top of the other pages, so the one placed last wins where two overlap.
   */
  on('page:show', (id: string, sessionId: string, url: string | null, rect: Rect, owner: string, bg: string) => {
    const w = getWin()
    if (!w) return
    let p = pages.get(id)
    if (!p) {
      p = create(String(id), String(sessionId), String(bg || '#ffffff'))
      if (url) load(p, String(url))
      push(p)
    } else {
      push(p)
    }
    p.owner = String(owner)
    p.gen++
    place(p, rect)
    w.contentView.addChildView(p.view)
    p.view.setVisible(true)
  })
  on('page:bounds', (id: string, rect: Rect) => {
    const p = pages.get(id)
    if (p) place(p, rect)
  })
  on('page:hide', (id: string, owner: string) => {
    const p = pages.get(id)
    if (!p || (owner && p.owner !== owner)) return
    p.gen++
    p.view.setVisible(false)
  })
  /**
   * Something of the app opens over the page (a dialog, a menu, the palette, a tooltip). The page is a native
   * view and would draw over it, so it hides; the renderer shows this picture of it in its place meanwhile.
   */
  handle('page:cover', async (id: string) => {
    const p = pages.get(id)
    if (!p || !p.view.getVisible()) return null
    const gen = ++p.gen
    const img = await p.view.webContents.capturePage().catch(() => null)
    if (p.gen !== gen) return null
    p.view.setVisible(false)
    return img && !img.isEmpty() ? img.toDataURL() : null
  })
  on('page:load', (id: string, url: string) => {
    const p = pages.get(id)
    if (p) load(p, String(url))
  })
  on('page:go', (id: string, how: PageNav) => {
    const p = pages.get(id)
    if (p && ['back', 'forward', 'reload', 'stop'].includes(how)) go(p, how)
  })
  on('page:focus', (id: string) => pages.get(id)?.view.webContents.focus())
  on('page:close', (id: string) => {
    const p = pages.get(id)
    if (p) close(p)
  })
  on('page:close-session', (sessionId: string) => closePagesOf(String(sessionId)))
  handle('page:state', (id: string) => {
    const p = pages.get(id)
    return p ? state(p) : null
  })
  // The person's own browser; http too, since dev servers have no certificate.
  on('page:external', (url: string) => {
    if (allowedUrl(String(url))) void openBrowser(String(url)).catch(() => {})
  })
}
