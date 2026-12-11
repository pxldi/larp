// The side panel's browser and the pinned web apps: web pages in WebContentsViews laid over the app's window where
// the renderer keeps a placeholder. The browser's pages live in one partition of their own, each web app in its
// app's partition (shared/webapps.mts), all apart from the app's session, with no preload, no node and a
// sandboxed renderer. Pages get no permissions (a web app may get notifications), load only http(s), and download
// nothing. A web app's tab stays on its app's hosts; a link anywhere else opens in the person's browser.
import { app, BrowserWindow, clipboard, Menu, type MenuItemConstructorOptions, session, type Session as WebSession, type WebContents, WebContentsView } from 'electron'
import { allowedUrl, frameAllowed, isBlank, type PageNav, type PageState, type Rect, viewBounds } from '../../shared/browser.mts'
import { appFor, appHosts, appOfPage, appPageId, appPartition, hostAllowed, isAppPage, type WebApp } from '../../shared/webapps.mts'
import { openBrowser } from './browser'
import { APP_ID } from '../../shared/brand.mts'

/** Logins to dev servers and sites survive restarts here, and never mix with the app's own storage. */
export const PARTITION = `persist:${APP_ID}-browser`
/** The `session` of every web app page: no session of the daemon, so none ever closes them. */
export const APPS = '@apps'

interface Page {
  id: string
  session: string
  /** The web app it shows, or null for a page of the browser. */
  app: string | null
  view: WebContentsView
  /** The placeholder that showed it last; a hide from an older one (a docked copy after a pop-out) is ignored. */
  owner: string | null
  /** Counts shows and covers, so a snapshot that finishes after the page was shown again does not hide it. */
  gen: number
  rect: Rect | null
  error: PageState['error']
}

const pages = new Map<string, Page>()
const sessions = new Map<string, WebSession>()
/** A web app's login popups (window.open to its own hosts), by their contents, with the page that opened them. */
const popups = new Map<WebContents, Page>()
let apps: () => WebApp[] = () => []
const appOf = (p: Page | undefined): WebApp | null => (p?.app ? (apps().find((a) => a.id === p.app) ?? null) : null)
const pageOf = (wc: WebContents | null): Page | undefined =>
  wc ? ([...pages.values()].find((x) => x.view.webContents === wc) ?? popups.get(wc)) : undefined

/** Copying from a page (a docs site's copy button) needs a click; notifications only a web app switched on for them. */
function permitted(wc: WebContents | null, perm: string): boolean {
  if (perm === 'clipboard-sanitized-write') return true
  return perm === 'notifications' && !!appOf(pageOf(wc))?.notify
}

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

function ses(name = PARTITION): WebSession {
  const had = sessions.get(name)
  if (had) return had
  const s = session.fromPartition(name)
  s.setPermissionRequestHandler((wc, perm, cb) => cb(permitted(wc, perm)))
  s.setPermissionCheckHandler((wc, perm) => permitted(wc, perm))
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
  // Sites that turn Electron away (some logins do, and Teams may) see the Chrome it is built on. Electron puts
  // the app's name with the app's version in, and the name may be the keyring's (src/main/index.ts).
  const own = new RegExp(`\\s(?:[^\\s/]+/${app.getVersion().replace(/\./g, '\\.')}|Electron/\\S+)(?=\\s|$)`, 'g')
  s.setUserAgent(s.getUserAgent().replace(own, ''))
  sessions.set(name, s)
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

function create(id: string, sessionId: string, bg: string, app: WebApp | null = null): Page {
  const part = app ? appPartition(app) : PARTITION
  const view = new WebContentsView({
    webPreferences: {
      partition: part,
      session: ses(part),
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
      focusOnNavigation: !!app
    }
  })
  view.setBackgroundColor(bg)
  view.setVisible(false)
  const p: Page = { id, session: sessionId, app: app?.id ?? null, view, owner: null, gen: 0, rect: null, error: null }
  const wc = view.webContents

  // Only web pages: no file:, the app's adfile:, chrome: or any other scheme, in any frame. Frames inside a
  // page may also show what the page made itself (srcdoc, blob:, data:). A web app's page itself stays on its
  // hosts; its frames may come from anywhere, as Outlook's and Teams' do.
  const guard = (e: { preventDefault: () => void }, url: string, main: boolean): void => {
    if (frameAllowed(url, main) && !(main && p.app && !onApp(p, url))) return
    e.preventDefault()
    if (main && p.app) leave(p, url)
    else if (main) notify(p, 'page:blocked', url)
  }
  wc.on('will-frame-navigate', (e) => guard(e, e.url, e.isMainFrame))
  wc.on('will-redirect', (e) => guard(e, e.url, e.isMainFrame))
  wc.on('will-attach-webview', (e) => e.preventDefault())
  // A link to a new window opens as a page of its own in the panel; nothing gets a window. A web app may open
  // a window on its own hosts (a login popup), also a blank one it then sends there; any other link leaves it.
  wc.setWindowOpenHandler(({ url }) => {
    if (p.app && (onApp(p, url) || isBlank(url)))
      return { action: 'allow', overrideBrowserWindowOptions: { width: 560, height: 720, parent: win() ?? undefined, autoHideMenuBar: true, backgroundColor: bg } }
    if (p.app) leave(p, url)
    else if (allowedUrl(url)) notify(p, 'page:open', url)
    else if (!isBlank(url)) notify(p, 'page:blocked', url)
    return { action: 'deny' }
  })
  wc.on('did-create-window', (child) => popup(p, child))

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
        p.app
          ? { label: 'Open link here', click: () => (onApp(p, m.linkURL) ? load(p, m.linkURL) : leave(p, m.linkURL)) }
          : { label: 'Open link in a new page', click: () => notify(p, 'page:open', m.linkURL) },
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

/** Whether a web app's page may show `url` itself. */
const onApp = (p: Page, url: string): boolean => {
  const app = appOf(p)
  return !!app && hostAllowed(url, appHosts(app))
}

/**
 * A web app's page went for an address off its hosts. Another app's own page opens in that app's tab (an
 * Outlook link to a Teams meeting); anything else in the person's browser, where a work login usually already is.
 */
function leave(p: Page, url: string): void {
  if (!allowedUrl(url)) return
  const other = appFor(url, apps(), p.app)
  if (other) {
    const q = pages.get(appPageId(other.id))
    if (q) load(q, url)
    else appPage(other, '#ffffff', url)
    const w = win()
    if (w && !w.isDestroyed()) w.webContents.send('webapps:show', other.id)
    return
  }
  void openBrowser(url).catch(() => {})
}

/** A window a web app opened on its own hosts (a login popup): kept on those hosts, its own links leave. */
function popup(p: Page, child: BrowserWindow): void {
  const wc = child.webContents
  popups.set(wc, p)
  wc.once('destroyed', () => popups.delete(wc))
  child.setMenu(null)
  const guard = (e: { preventDefault: () => void }, url: string, main: boolean): void => {
    if (!main ? frameAllowed(url, false) : onApp(p, url) || isBlank(url)) return
    e.preventDefault()
    if (!main) return
    leave(p, url)
    // A blank window that was only a way to open a link elsewhere has nothing left to show.
    const at = wc.getURL()
    if (!at || isBlank(at)) child.close()
  }
  wc.on('will-frame-navigate', (e) => guard(e, e.url, e.isMainFrame))
  wc.on('will-redirect', (e) => guard(e, e.url, e.isMainFrame))
  wc.on('will-attach-webview', (e) => e.preventDefault())
  wc.setWindowOpenHandler(({ url }) => {
    leave(p, url)
    return { action: 'deny' }
  })
}

/** A web app's page, made and loaded (`url`, else the app's own) when it does not exist yet. */
function appPage(app: WebApp, bg: string, url?: string): Page {
  const id = appPageId(app.id)
  const had = pages.get(id)
  if (had) return had
  const p = create(id, APPS, bg, app)
  load(p, url ?? app.url)
  push(p)
  return p
}

/** The list of web apps changed: pages of removed or changed apps close; a removed app's own storage goes. */
export function appsChanged(before: WebApp[], after: WebApp[]): void {
  for (const a of before) {
    const now = after.find((b) => b.id === a.id)
    if (now && now.url === a.url && now.hosts.join() === a.hosts.join()) continue
    const p = pages.get(appPageId(a.id))
    if (p) close(p)
    if (!now && !after.some((b) => appPartition(b) === appPartition(a))) void ses(appPartition(a)).clearStorageData().catch(() => {})
  }
}

function load(p: Page, url: string): void {
  if (!allowedUrl(url)) return notify(p, 'page:blocked', url)
  if (p.app && !onApp(p, url)) return leave(p, url)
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
  on: (channel: string, f: (...args: never[]) => void) => void,
  getApps: () => WebApp[]
): void {
  win = getWin
  appKey = keys
  apps = getApps
  /**
   * Show a page at a rectangle of the app's page (CSS pixels), creating it on first show with `url`. Showing
   * puts it on top of the other pages, so the one placed last wins where two overlap.
   */
  on('page:show', (id: string, sessionId: string, url: string | null, rect: Rect, owner: string, bg: string) => {
    const w = getWin()
    if (!w) return
    let p = pages.get(id)
    if (!p && isAppPage(String(id))) {
      // A web app's page loads what main has for the app, whatever the renderer sends.
      const app = getApps().find((a) => a.id === appOfPage(String(id)))
      if (!app) return
      p = appPage(app, String(bg || '#ffffff'))
    } else if (!p) {
      p = create(String(id), String(sessionId), String(bg || '#ffffff'))
      if (url) load(p, String(url))
      push(p)
    } else {
      // A reloaded renderer knows nothing of the page yet (its title, so its badge).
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
  // A web app in the sidebar loads at start, for its unread badge.
  on('webapps:warm', (id: string, bg: string) => {
    const app = getApps().find((a) => a.id === String(id))
    if (!app) return
    const had = pages.get(appPageId(app.id))
    // An existing page tells a reloaded renderer its title again.
    if (had) push(had)
    else appPage(app, String(bg || '#ffffff'))
  })
  // The person's own browser; http too, since dev servers have no certificate.
  on('page:external', (url: string) => {
    if (allowedUrl(String(url))) void openBrowser(String(url)).catch(() => {})
  })
}
