import { useShown } from '@/lib/shown'
import { ArrowLeft, ArrowRight, ExternalLink, Globe, Plus, RotateCw, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { addressToUrl, localUrls, overlaps, type PageState, pageLabel, type Rect, shownUrl } from '../../../../../shared/browser.mts'
import type { Session } from '../../../../../shared/protocol'
import { Hint } from '@/components/ui/tooltip'
import { closePage, loadPage, newPage, openPage, ownPage, showPage, usePageState } from '@/lib/browser'
import type { SidePage, SideState } from '@/lib/sidepanel'
import { useTranscript } from '@/lib/transcripts'

/**
 * The side panel's browser: a strip of its pages once there are two, the address bar with back, forward and
 * reload, and the page. The page is a view of its own in main, laid over the placeholder here; a new page and
 * a page that failed to load are drawn here instead.
 */
export function BrowserTab({ s, state }: { s: Session; state: SideState }) {
  const { pages, active } = state.browser
  const page = pages.find((p) => p.id === active) ?? null
  const ps = usePageState(page?.id ?? null)
  useEffect(() => {
    for (const p of pages) ownPage(s.id, p.id)
  }, [s.id, pages])
  // A link or the address bar asked for a load. A page main already has loads it here, also while it shows a
  // failed load and has no placeholder; a new one gets its address when the placeholder first shows it.
  useEffect(() => {
    if (!page?.go || loaded.get(page.id) === page.go || !made.has(page.id)) return
    window.pages.load(page.id, page.url)
    loaded.set(page.id, page.go)
  }, [page?.id, page?.go, page?.url])
  const live = !!page?.url && !ps?.error
  return (
    <div data-browser={s.id} className="flex h-full min-h-0 flex-col">
      {pages.length > 1 && <PageStrip session={s.id} pages={pages} active={active} />}
      <Toolbar session={s.id} page={page} ps={ps} />
      <div className="relative min-h-0 flex-1 bg-surface">
        {page && live && <PageHost key={page.id} session={s.id} page={page} />}
        {!page || !page.url ? <Start s={s} /> : ps?.error ? <Failed session={s.id} page={page} error={ps.error} /> : null}
      </div>
    </div>
  )
}

function PageStrip({ session, pages, active }: { session: string; pages: SidePage[]; active: string | null }) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-0.5 border-b border-line px-1.5">
      {pages.map((p) => (
        <PageChip key={p.id} session={session} page={p} on={p.id === active} />
      ))}
    </div>
  )
}

/** A page in the strip. Like the panel's own tabs, chips shrink before anything scrolls out of sight. */
function PageChip({ session, page, on }: { session: string; page: SidePage; on: boolean }) {
  const ps = usePageState(page.id)
  const url = ps?.url || page.url
  const label = pageLabel(url, ps?.title ?? page.title)
  return (
    <div
      data-page-tab={page.id}
      className={[
        'group/pt relative flex h-6 max-w-[200px] min-w-0 items-center rounded-md transition-colors',
        on ? 'bg-surface-2 text-fg' : 'text-fg-3 hover:bg-surface-2 hover:text-fg-2'
      ].join(' ')}
    >
      <Hint label={label} cut>
        <button
          onClick={() => showPage(session, page.id)}
          className={['flex h-6 min-w-0 items-center gap-1.5 pl-2 text-[12px]', on ? 'pr-1' : 'pr-2'].join(' ')}
        >
          <Globe size={12} className={['shrink-0', ps?.loading ? 'text-brand' : ''].join(' ')} />
          <span className="truncate">{label}</span>
        </button>
      </Hint>
      <button
        aria-label={`Close ${label}`}
        onClick={() => closePage(session, page.id)}
        className={[
          'grid size-5 shrink-0 place-items-center rounded-md text-fg-3 transition-opacity hover:bg-[var(--border)] hover:text-fg focus-visible:opacity-100',
          on ? 'mr-0.5 opacity-70' : 'absolute right-0.5 bg-surface-2 opacity-0 group-hover/pt:opacity-100'
        ].join(' ')}
      >
        <X size={11} />
      </button>
    </div>
  )
}

function NavButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
      <button
        aria-label={label}
        onClick={onClick}
        disabled={disabled}
        className="grid size-6 shrink-0 place-items-center rounded-md text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg disabled:text-fg-3/40 disabled:hover:bg-transparent"
      >
        {children}
      </button>
  )
}

function Toolbar({ session, page, ps }: { session: string; page: SidePage | null; ps: PageState | null }) {
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  const url = ps?.url && ps.url !== 'about:blank' ? ps.url : (page?.url ?? '')
  const id = page?.id ?? null
  const loading = !!ps?.loading && !!page?.url
  // A copy of this panel that a pane keeps hidden (lib/shown.ts) leaves the cursor to the one in view.
  const shown = useShown()

  // Ctrl+L in the page, and a new page, put the cursor here.
  useEffect(() => {
    if (!shown) return
    const h = (e: Event): void => {
      if ((e as CustomEvent<string>).detail !== id) return
      input.current?.focus()
      input.current?.select()
    }
    addEventListener('larp:page-address', h)
    return () => removeEventListener('larp:page-address', h)
  }, [id, shown])
  useEffect(() => {
    if (shown && page && !page.url) input.current?.focus()
  }, [page, shown])

  const submit = (): void => {
    const u = addressToUrl(draft ?? '')
    if (!u) {
      setBad(true)
      return
    }
    setDraft(null)
    setBad(false)
    input.current?.blur()
    if (page) {
      loadPage(session, page.id, u)
      // Pages do not take the focus when they load (main/pages.ts); an address typed here wants it.
      window.pages.focus(page.id)
    } else openPage(session, u)
  }

  return (
    <div className="relative shrink-0 border-b border-line">
      <div className="flex h-9 items-center gap-0.5 px-1.5">
        <NavButton label="Back" disabled={!ps?.back} onClick={() => id && window.pages.go(id, 'back')}>
          <ArrowLeft size={13} />
        </NavButton>
        <NavButton label="Forward" disabled={!ps?.forward} onClick={() => id && window.pages.go(id, 'forward')}>
          <ArrowRight size={13} />
        </NavButton>
        <NavButton label={loading ? 'Stop' : 'Reload'} disabled={!page?.url} onClick={() => id && window.pages.go(id, loading ? 'stop' : 'reload')}>
          {loading ? <X size={13} /> : <RotateCw size={12} />}
        </NavButton>
        <form
          className="mx-0.5 min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <input
            ref={input}
            data-address
            spellCheck={false}
            aria-label="Address"
            aria-invalid={bad}
            placeholder="Type an address, like localhost:5173"
            value={draft ?? shownUrl(url)}
            onChange={(e) => {
              setDraft(e.target.value)
              setBad(false)
            }}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => !bad && setDraft(null)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              setDraft(null)
              setBad(false)
              e.currentTarget.blur()
            }}
            className={[
              'h-7 w-full rounded-md border bg-surface-2 px-2 font-mono text-[11.5px] text-fg outline-none placeholder:font-sans placeholder:text-fg-3',
              bad ? 'border-[var(--bad)]/60' : 'border-transparent focus:border-line-strong'
            ].join(' ')}
          />
        </form>
        <NavButton label="Open in your browser" disabled={!page?.url} onClick={() => url && window.pages.external(url)}>
          <ExternalLink size={12} />
        </NavButton>
        <NavButton label="New page" onClick={() => newPage(session)}>
          <Plus size={13} />
        </NavButton>
      </div>
      {bad && <div className="px-3 pb-1.5 text-[11px] text-[var(--bad-text)]">Only web addresses open here, like localhost:5173 or example.com.</div>}
      {loading && <div data-page-loading className="absolute inset-x-0 -bottom-px h-0.5 overflow-hidden"><div className="page-loading h-full w-1/3 bg-brand" /></div>}
    </div>
  )
}

/**
 * Everything the app draws over its page that a native view would hide. Dialogs (the palette and the image
 * viewer are dialogs too) and the setup and intro screens hide the page wherever they are.
 */
const MODAL = '[role="dialog"],[role="alertdialog"],[data-arrival]'
/**
 * Menus, lists, tooltips, toasts, and what a drag draws (`data-overlay`, the board's lifted card) only where
 * they meet the page.
 */
const FLOATING =
  '[role="menu"],[role="listbox"],[role="tooltip"],[data-radix-popper-content-wrapper],[data-sonner-toast],[data-overlay],.app-overlay'

const OVER = `${MODAL},${FLOATING}`
/** The elements MODAL and FLOATING match, found again only after the document changed (see PageHost). */
type Over = { modal: Element[]; floating: Element[] }
const findOver = (): Over => ({ modal: [...document.querySelectorAll(MODAL)], floating: [...document.querySelectorAll(FLOATING)] })

function covered(r: Rect, over: Over): boolean {
  for (const el of over.modal) if (el.isConnected && el.getClientRects().length) return true
  for (const el of over.floating) {
    if (!el.isConnected) continue
    const b = el.getBoundingClientRect()
    if (b.width && b.height && overlaps(r, b)) return true
  }
  return false
}

const surface = (): string => getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || '#ffffff'

/** Pages main already made, and the load each one last got, kept across mounts (pop-out, tab switches). */
const made = new Set<string>()
const loaded = new Map<string, number>()
/** After anything happens, a page host checks every frame for this many frames; then every SLOW_MS. */
const HOT_FRAMES = 60
const SLOW_MS = 250

/**
 * The placeholder a page is laid over. It checks where it is and whether it can be seen: the panel is dragged,
 * moved, popped out and hidden without telling anyone, and a dialog or menu can open over it at any time. While
 * something is over it the page hides and a picture of it stands in. It checks every frame for a second after
 * input, a resize, an overlay coming or going or a change to its own parents, and four times a second
 * otherwise, so a page nobody touches does not keep the app drawing frames.
 */
export function PageHost({ session, page }: { session: string; page: SidePage }) {
  const box = useRef<HTMLDivElement>(null)
  const [snap, setSnap] = useState<string | null>(null)
  const url = useRef(page.url)
  url.current = page.url
  // In a tab its pane keeps hidden: the native view goes and the checks stop until the tab shows. The page lives
  // on in main, so showing it again does not load it again.
  const shown = useShown()

  useEffect(() => {
    if (!shown) return
    const id = page.id
    const owner = `${id}:${Math.random().toString(36).slice(2)}`
    let raf = 0
    let slow: ReturnType<typeof setTimeout> | undefined
    // Frames left to check at full rate.
    let hot = HOT_FRAMES
    // The two selectors walk the whole document: with a long chat mounted, running them every frame kept the
    // renderer busy for most of each frame while the app sat idle.
    let over: Over | null = null
    let mode: 'hidden' | 'shown' | 'covered' = 'hidden'
    let last = ''
    let clear: ReturnType<typeof setTimeout> | undefined
    const tick = (): void => {
      raf = 0
      slow = undefined
      check()
      if (hot > 0) {
        hot--
        raf = requestAnimationFrame(tick)
      } else slow = setTimeout(tick, SLOW_MS)
    }
    const wake = (): void => {
      hot = HOT_FRAMES
      if (!slow) return
      clearTimeout(slow)
      slow = undefined
      raf = requestAnimationFrame(tick)
    }
    const check = (): void => {
      const el = box.current
      if (!el) return
      const b = el.getBoundingClientRect()
      const r: Rect = { x: b.x, y: b.y, width: b.width, height: b.height }
      const seen = b.width >= 2 && b.height >= 2 && document.visibilityState === 'visible' && el.checkVisibility()
      if (!seen) {
        if (mode !== 'hidden') window.pages.hide(id, owner)
        mode = 'hidden'
        return
      }
      over ??= findOver()
      // A side panel that slides (SidePanel.tsx DockedPanel) moves the page by a transform the pane does not clip.
      if (el.closest('[data-sliding]') || covered(r, over)) {
        if (mode === 'shown') {
          mode = 'covered'
          void window.pages.cover(id).then((pic) => {
            if (mode === 'covered' && pic) setSnap(pic)
          })
        }
        return
      }
      // The zoom of the app changes the page's place in the window without moving it in the app's page.
      const key = `${r.x},${r.y},${r.width},${r.height},${devicePixelRatio}`
      if (mode !== 'shown') {
        window.pages.show(id, session, made.has(id) ? null : url.current || null, r, owner, surface())
        if (!made.has(id)) {
          made.add(id)
          loaded.set(id, page.go ?? 0)
        }
        mode = 'shown'
        last = key
        // The picture stays until the page has drawn again.
        clearTimeout(clear)
        clear = setTimeout(() => mode === 'shown' && setSnap(null), 150)
      } else if (key !== last) {
        window.pages.bounds(id, r)
        last = key
        hot = HOT_FRAMES
      }
    }
    raf = requestAnimationFrame(tick)
    const events = [
      'pointerdown',
      'pointermove',
      'pointerup',
      'wheel',
      'keydown',
      'resize',
      'focusin',
      'transitionrun',
      'animationstart',
      'visibilitychange',
    ] as const
    for (const ev of events) window.addEventListener(ev, wake, { capture: true, passive: true })
    // Dialogs, menus, tooltips and toasts come as new nodes in a portal, and a class on one of the host's own
    // parents can hide it. Every other change (a chat or a terminal drawing) is left to the slow check.
    const poke = (): void => {
      over = null
      wake()
    }
    const known = (n: Node): boolean => !!over && [...over.modal, ...over.floating].some((e) => n === e || n.contains(e))
    const mo = new MutationObserver((records) => {
      const host = box.current
      for (const m of records) {
        const t = m.target as Element
        if (m.type === 'attributes') {
          if ((host && t.contains(host)) || t.matches(OVER) || known(t)) return poke()
          continue
        }
        for (const n of m.addedNodes) if (n instanceof Element && (n.matches(OVER) || n.querySelector(OVER))) return poke()
        for (const n of m.removedNodes) if (known(n)) return poke()
      }
    })
    mo.observe(document.body, { childList: true, subtree: true, attributeFilter: ['class', 'hidden', 'role', 'data-overlay', 'data-arrival', 'data-sliding'] })
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(slow)
      for (const ev of events) window.removeEventListener(ev, wake, { capture: true })
      mo.disconnect()
      clearTimeout(clear)
      window.pages.hide(id, owner)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id, session, shown])

  return (
    <div ref={box} data-page-host={page.id} className="absolute inset-0">
      {snap && <img src={snap} alt="" draggable={false} className="pointer-events-none size-full object-fill select-none" />}
    </div>
  )
}

/** A page with no address: the dev servers the session printed, newest first. */
function Start({ s }: { s: Session }) {
  const items = useTranscript(s.id)
  const urls = useMemo(() => {
    const text = items.map((it) => (it.k === 'result' || it.k === 'assistant' ? it.text : '')).join('\n')
    return localUrls(text).reverse().slice(0, 6)
  }, [items])
  return (
    <div data-browser-start className="grid h-full place-items-center overflow-y-auto p-6">
      <div className="w-full max-w-[320px] text-center">
        <Globe size={22} className="mx-auto text-fg-3" />
        <p className="mt-3 text-[13px] text-fg-2">Type an address above to open a page.</p>
        {urls.length ? (
          <div className="mt-5 text-left">
            <div className="mb-1.5 px-2.5 text-[11px] font-medium text-fg-3">Printed by this session</div>
            {urls.map((u) => (
              <button
                key={u}
                data-dev-url={u}
                onClick={() => openPage(s.id, u)}
                className="flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left font-mono text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                <Globe size={12} className="shrink-0 text-fg-3" />
                <span className="truncate">{shownUrl(u)}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="mt-1.5 text-[12px] text-fg-3">Dev servers this session starts show up here.</p>
        )}
      </div>
    </div>
  )
}

/** Chromium's error names, in words, for the ones a dev server gives most. */
export function why(code: number, text: string, url: string): string {
  let host = url
  try {
    host = new URL(url).host
  } catch {
    /* keep it */
  }
  if (text === 'ERR_CONNECTION_REFUSED') return `Nothing answers at ${host}. Is the server running?`
  if (text === 'ERR_NAME_NOT_RESOLVED') return `${host} was not found.`
  if (text === 'ERR_INTERNET_DISCONNECTED') return 'This computer is offline.'
  if (text.startsWith('ERR_CERT')) return `The certificate of ${host} is not valid.`
  if (code === 0) return text
  return `${host} did not load (${text || code}).`
}

function Failed({ session, page, error }: { session: string; page: SidePage; error: NonNullable<PageState['error']> }) {
  return (
    <div data-page-failed className="grid h-full place-items-center p-6">
      <div className="max-w-[320px] text-center">
        <p className="text-[13px] text-fg-2">{why(error.code, error.text, error.url || page.url)}</p>
        <div className="mt-4 flex justify-center gap-2">
          <button
            onClick={() => window.pages.go(page.id, 'reload')}
            className="h-7 rounded-md border border-line px-3 text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
          >
            Try again
          </button>
          <button
            onClick={() => window.pages.external(error.url || page.url)}
            className="h-7 rounded-md px-3 text-[12px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg"
          >
            Open in your browser
          </button>
          <button
            onClick={() => closePage(session, page.id)}
            className="h-7 rounded-md px-3 text-[12px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
