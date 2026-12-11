// Terminals live outside React: one xterm per session, created once and moved between panes, so
// re-arranging the layout never re-attaches (no flicker, no scrollback replay).
import { getPref, onPrefs } from './prefs'
import { openLink } from './browser'
import { syncScheme } from '../themes/apply'
import { resolveScheme } from '../themes/schemes.mts'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal } from '@xterm/xterm'

interface Entry {
  term: Terminal
  fit: FitAddon
  el: HTMLDivElement
  opened: boolean
}

const entries = new Map<string, Entry>()
const mounted = new Set<Entry>()
let listening = false
/** While a divider is dragged, terminals keep their size; they fit once when it is let go. */
let dragging = false

export function setDragging(on: boolean): void {
  dragging = on
  if (!on && !fitHolds) for (const e of mounted) fit(e)
}

/** Holds of `holdFits` still running. */
let fitHolds = 0

/**
 * While panes animate their size (a split opening, a pane closing, maximize), terminals keep their size for `ms`
 * and fit once at the end: a fit on every frame resized the session's screen a dozen times.
 */
export function holdFits(ms: number): void {
  fitHolds++
  setTimeout(() => {
    fitHolds--
    if (!fitHolds && !dragging) for (const e of mounted) fit(e)
  }, ms)
}

/** A blinking cursor moves on its own, so zen keeps it still whatever the setting says. */
const blink = (): boolean => getPref('terminal.cursorBlink') && !getPref('zen')

/**
 * The terminal colours: the colour scheme's terminal port, or LARP's own. The background is the pane's --surface,
 * so no seam shows at the edge. LARP's own foreground and cursor come from the tokens, as they did before schemes.
 * Zen: the output keeps its colours; the cursor and the selection, which are the app's, go grey.
 */
function theme(): Record<string, string> {
  const css = getComputedStyle(document.documentElement)
  const v = (n: string): string => css.getPropertyValue(n).trim()
  const dark = document.documentElement.classList.contains('dark')
  const r = resolveScheme(getPref('look.scheme'), dark)
  const t: Record<string, string> = { ...r.variant.terminal, background: v('--surface'), cursorAccent: v('--surface') }
  if (!r.attr) {
    t.foreground = v('--text')
    t.cursor = v('--accent')
  }
  if (getPref('zen')) {
    t.cursor = v('--text')
    t.selectionBackground = dark ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.16)'
  }
  return t
}

function listen(): void {
  if (listening) return
  listening = true
  window.larp.onData((id, data) => entries.get(id)?.term.write(data))
}

function entry(id: string): Entry {
  let e = entries.get(id)
  if (e) return e
  listen()
  const el = document.createElement('div')
  el.className = 'agent-term'
  const term = new Terminal({
    fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
    fontSize: getPref('terminal.fontSize'),
    lineHeight: 1,
    letterSpacing: 0,
    cursorBlink: blink(),
    allowProposedApi: true,
    scrollback: 10_000,
    rescaleOverlappingGlyphs: true,
    smoothScrollDuration: 0,
    scrollSensitivity: 2,
    fastScrollSensitivity: 8,
    theme: theme(),
    // Claude Code prints OSC 8 links. Web pages open in the side panel's browser (Ctrl+click: the person's
    // browser); anything else goes to main, which turns window.open into openExternal.
    linkHandler: { activate: (ev, uri) => openLink(id, uri, ev) || window.open(uri, '_blank'), allowNonHttpProtocols: false }
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.onData((d) => window.larp.input(id, d))
  term.onResize(({ cols, rows }) => window.larp.resize(id, cols, rows))
  e = { term, fit, el, opened: false }
  entries.set(id, e)
  return e
}

type Sel = [number, number] | undefined
interface RenderInternals {
  _isPaused?: boolean
  _needsFullRefresh?: boolean
  _selectionState?: { start: Sel }
  handleSelectionChanged?: (start: Sel, end: Sel, columnSelectMode: boolean) => void
}

/**
 * xterm redraws its selection layer after every scroll, and the DOM renderer does that by building every row
 * again, even while the terminal is out of view and its other drawing is paused. A hidden tab's terminal has no
 * size, so each row also measured each of its glyphs again: 12,500 measurements in 2 s for 8 hidden sessions
 * printing. With no selection to draw or clear, a paused terminal skips that and draws once it is in view again.
 * Uses xterm internals; if they change, the terminal works as before.
 */
function holdSelectionRedraws(term: Terminal): void {
  const rs = (term as unknown as { _core?: { _renderService?: RenderInternals } })._core?._renderService
  const orig = rs?.handleSelectionChanged
  if (!rs || typeof orig !== 'function' || !('_isPaused' in rs)) return
  rs.handleSelectionChanged = (start, end, columnSelectMode) => {
    if (rs._isPaused && !start && !end && !rs._selectionState?.start) {
      rs._needsFullRefresh = true
      return
    }
    orig.call(rs, start, end, columnSelectMode)
  }
}

function fit(e: Entry): void {
  // A host out of layout (a hidden tab's) has no size: fitting to it would shrink the session's screen to 1 row.
  if (dragging || fitHolds || !e.el.parentElement?.offsetWidth) return
  try {
    e.fit.fit()
  } catch {
    /* not laid out */
  }
}

/**
 * The places a session's terminal can show in, per session: the chat's hidden host (priority 0), the side
 * panel's Terminal (1) and the pane's Terminal view (2). The terminal sits in the highest, latest one, and
 * falls back to the next when that goes. Kept apart from the terminal itself, so a resume (a fresh terminal)
 * lands in the same place.
 */
interface Host {
  el: HTMLElement
  prio: number
  seq: number
}
const hosts = new Map<string, Host[]>()
let seq = 0

function place(id: string): void {
  const e = entries.get(id)
  const list = hosts.get(id) ?? []
  if (!e || !list.length) return
  const best = list.reduce((a, b) => (b.prio > a.prio || (b.prio === a.prio && b.seq > a.seq) ? b : a))
  if (e.el.parentElement === best.el) return
  best.el.appendChild(e.el)
  if (e.opened)
    requestAnimationFrame(() => {
      fit(e)
      e.term.refresh(0, e.term.rows - 1)
    })
  dispatchEvent(new CustomEvent('larp:term-place', { detail: id }))
}

/** Whether the session's terminal sits in this host right now (another host may outrank it). */
export function holds(id: string, host: HTMLElement | null): boolean {
  return !!host && entries.get(id)?.el.parentElement === host
}

/**
 * Put the session's terminal into `host` (opening and attaching it the first time). `prio` 0 is for a host
 * nobody sees: any visible one wins over it.
 */
export function mount(id: string, host: HTMLElement, prio = 1): () => void {
  const e = entry(id)
  const h: Host = { el: host, prio, seq: ++seq }
  hosts.set(id, [...(hosts.get(id) ?? []), h])
  place(id)
  if (!e.opened) {
    e.opened = true
    e.term.open(e.el)
    holdSelectionRedraws(e.term)
    const uni = new Unicode11Addon()
    e.term.loadAddon(uni)
    e.term.unicode.activeVersion = '11'
    try {
      const gl = new WebglAddon()
      gl.onContextLoss(() => gl.dispose())
      e.term.loadAddon(gl)
    } catch {
      /* falls back to the DOM renderer */
    }
    fit(e)
    void window.larp.attach(id, e.term.cols, e.term.rows)
  }
  const ro = new ResizeObserver(() => requestAnimationFrame(() => e.el.parentElement === host && fit(e)))
  ro.observe(host)
  mounted.add(e)
  return () => {
    ro.disconnect()
    const left = (hosts.get(id) ?? []).filter((x) => x !== h)
    hosts.set(id, left)
    if (left.length) place(id)
    else {
      hosts.delete(id)
      mounted.delete(e)
      if (e.el.parentElement === host) host.removeChild(e.el)
    }
  }
}

/**
 * Change the priority of a host `mount` made, in place: a kept tab that shows again or hides. Taking the terminal
 * out of the document and putting it back would remove and add its style sheets, and each of those makes Blink
 * restyle every animated element of the page (about 20 ms per tab switch with 8 tabs and live sessions).
 */
export function reprioritize(id: string, host: HTMLElement, prio: number): void {
  const h = hosts.get(id)?.find((x) => x.el === host)
  if (!h || h.prio === prio) return
  if (prio > h.prio) h.seq = ++seq
  h.prio = prio
  place(id)
}

/**
 * Whether the session's terminal is on the alternate screen (Claude Code's fullscreen mode, which draws for
 * a fixed screen size instead of scrolling lines). Calls back now and on every switch.
 */
export function onAltScreen(id: string, cb: (alt: boolean) => void): () => void {
  const e = entry(id)
  cb(e.term.buffer.active.type === 'alternate')
  const d = e.term.buffer.onBufferChange((b) => cb(b.type === 'alternate'))
  return () => d.dispose()
}

/** The visible screen of a session's terminal as plain lines (bottom last). */
export function screen(id: string): string[] {
  const e = entries.get(id)
  if (!e) return []
  const b = e.term.buffer.active
  const out: string[] = []
  for (let y = 0; y < e.term.rows; y++) out.push(b.getLine(b.viewportY + y)?.translateToString(true) ?? '')
  return out
}

// For debugging from devtools: larpScreen('<session id>')
;(window as unknown as { larpScreen: typeof screen }).larpScreen = screen

/** Called (throttled) whenever the terminal drew something. */
export function onDraw(id: string, cb: () => void): () => void {
  const e = entry(id)
  let t: number | undefined
  const d = e.term.onWriteParsed(() => {
    if (t) return
    t = window.setTimeout(() => {
      t = undefined
      cb()
    }, 120)
  })
  return () => {
    d.dispose()
    if (t) clearTimeout(t)
  }
}

/** Type into the session: text goes in as a paste (so newlines stay newlines), then Enter. */
export function send(id: string, text: string): void {
  const paste = text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text
  window.larp.input(id, paste)
  window.setTimeout(() => window.larp.input(id, '\r'), 40)
}

export function key(id: string, seq: string): void {
  window.larp.input(id, seq)
}

export function focus(id: string): void {
  entries.get(id)?.term.focus()
}

/** Forget a session's terminal (it stopped or was removed); a resume creates a fresh one. */
export function drop(id: string): void {
  const e = entries.get(id)
  if (!e) return
  void window.larp.detach(id)
  e.term.dispose()
  e.el.remove()
  entries.delete(id)
}

// Settings → Sessions: font size and cursor apply to the open terminals at once.
onPrefs((k) => {
  if (k === 'look.scheme') return retheme()
  if (k === 'zen') {
    const t = theme()
    for (const e of entries.values()) {
      e.term.options.theme = t
      e.term.options.cursorBlink = blink()
    }
    return
  }
  if (k !== 'terminal.fontSize' && k !== 'terminal.cursorBlink') return
  for (const e of entries.values()) {
    e.term.options.fontSize = getPref('terminal.fontSize')
    e.term.options.cursorBlink = blink()
    if (e.opened) fit(e)
  }
})

/** After a theme or colour scheme change: <html data-scheme> first, then every open terminal. */
export function retheme(): void {
  syncScheme(getPref('look.scheme'))
  const t = theme()
  for (const e of entries.values()) e.term.options.theme = t
}

/** Keys one after another with a pause, so Claude Code's input handling sees each on its own. */
export async function keys(id: string, seq: string[], gap = 70): Promise<void> {
  for (const [i, k] of seq.entries()) {
    if (i) await new Promise((r) => setTimeout(r, gap))
    window.larp.input(id, k)
  }
}

/**
 * A message with pictures: each file path goes in as a paste (Claude Code turns a pasted image path into
 * an attached image), then the text, then Enter.
 */
export async function submit(id: string, text: string, images: string[]): Promise<void> {
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  for (const p of images) {
    window.larp.input(id, `\x1b[200~${p}\x1b[201~`)
    await wait(350)
    window.larp.input(id, ' ')
    await wait(60)
  }
  if (text) window.larp.input(id, text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text)
  await wait(images.length ? 200 : 40)
  window.larp.input(id, '\r')
}
