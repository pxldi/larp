import { ArrowUpRight } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ConfluencePage } from '../../../../shared/jira'
import { ago, sanitize } from './Detail'
import { UserAvatar } from './icons'

/** A link to a page of this site's Confluence. */
export function isConfluence(href: string | null, site: string): boolean {
  if (!href) return false
  try {
    const u = new URL(href, site)
    return (
      u.origin === new URL(site).origin &&
      u.pathname.startsWith('/wiki/') &&
      /\/pages\/\d+|\/wiki\/x\/|pageId=/.test(u.href)
    )
  } catch {
    return false
  }
}

export function ConfluenceGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden data-zen-grey>
      <defs>
        <linearGradient id="cf-a" x1="99%" x2="34%" y1="112%" y2="38%">
          <stop offset="0" stopColor="#0052cc" />
          <stop offset="1" stopColor="#2684ff" />
        </linearGradient>
      </defs>
      <path
        fill="url(#cf-a)"
        d="M2.7 17.2c-.2.4-.5.9-.7 1.2a.6.6 0 0 0 .2.8l4.2 2.6a.6.6 0 0 0 .8-.2c.2-.3.4-.7.7-1.2 1.7-2.8 3.4-2.4 6.5-1l4.2 2a.6.6 0 0 0 .8-.3l2-4.5a.6.6 0 0 0-.3-.8c-.9-.4-2.6-1.2-4.2-2C10.8 10.9 6.1 11.1 2.7 17.2Z"
      />
      <path
        fill="url(#cf-a)"
        d="M21.3 6.8c.2-.4.5-.9.7-1.2a.6.6 0 0 0-.2-.8L17.6 2.2a.6.6 0 0 0-.8.2l-.7 1.2c-1.7 2.8-3.4 2.4-6.5 1l-4.2-2a.6.6 0 0 0-.8.3l-2 4.5a.6.6 0 0 0 .3.8c.9.4 2.6 1.2 4.2 2 6.1 2.9 10.8 2.7 14.2-3.4Z"
        transform="rotate(180 12 12)"
      />
    </svg>
  )
}

/** Page titles by URL, for the tab labels (filled as pages load). */
const titles = new Map<string, string>()
const titleSubs = new Set<() => void>()
export function pageTitle(url: string): string | null {
  return titles.get(url) ?? null
}
export function usePageTitle(url: string): string | null {
  return useSyncExternalStore(
    (cb) => {
      titleSubs.add(cb)
      return () => titleSubs.delete(cb)
    },
    () => titles.get(url) ?? null
  )
}

/** A Confluence page as the content of a tab: outline on the side, the page itself readable in the middle. */
export function ConfluencePage({ url, site, tracker }: { url: string; site: string; tracker: string }) {
  const [page, setPage] = useState<ConfluencePage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    setPage(null)
    setError(null)
    window.jira
      .confluence(tracker, url)
      .then((p) => {
        if (!alive) return
        setPage(p)
        titles.set(url, p.title)
        for (const f of titleSubs) f()
      })
      .catch((e: Error) => alive && setError(e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '')))
    return () => {
      alive = false
    }
  }, [url, tracker])

  const html = useMemo(() => (page ? sanitize(page.html, site, { imagePlaceholders: true }) : ''), [page, site])
  const toc = useMemo(() => {
    if (!html) return []
    const doc = new DOMParser().parseFromString(html, 'text/html')
    return [...doc.querySelectorAll('h1[id],h2[id],h3[id]')].map((h) => ({ id: h.id, text: h.textContent?.trim() ?? '', level: Number(h.tagName[1]) }))
  }, [html])
  const jump = (id: string): void =>
    scroller.current?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div data-confluence className="@container/page flex h-full min-h-0">
      {toc.length > 2 && (
        <nav className="hidden w-56 shrink-0 overflow-y-auto border-r border-line px-3 py-5 @[900px]/page:block">
          <div className="mb-2 px-2 text-[11.5px] font-medium text-fg-3">On this page</div>
          {toc.map((t) => (
            <button
              key={t.id}
              onClick={() => jump(t.id)}
              className="block w-full truncate rounded-md py-1 pr-2 text-left text-[12.5px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
              style={{ paddingLeft: 8 + (t.level - 1) * 12 }}
            >
              {t.text}
            </button>
          ))}
        </nav>
      )}
      <div ref={scroller} className="min-w-0 flex-1 overflow-y-auto px-8 pt-6 pb-16">
        {error ? (
          <div className="grid h-full place-items-center text-center text-[13px] text-fg-3">Page not loaded: {error}</div>
        ) : !page ? (
          <div className="mx-auto max-w-[80ch] space-y-4">
            <div className="skeleton h-7 w-2/3 rounded-lg" />
            <div className="skeleton h-3 w-40 rounded" />
            <div className="h-4" />
            {[92, 85, 97, 60, 88, 74].map((w, i) => (
              <div key={i} className="skeleton h-3 rounded" style={{ width: `${w}%` }} />
            ))}
          </div>
        ) : (
          <motion.article
            key={page.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="mx-auto max-w-[80ch]"
          >
            <div className="mb-3 flex items-center gap-2 text-[12px] text-fg-3">
              <ConfluenceGlyph size={14} />
              {page.space && (
                <span>
                  <span className="font-mono">{page.space.key}</span> · {page.space.name}
                </span>
              )}
              <button
                onClick={() => window.larp.openExternal(page.url ?? url)}
                className="ml-auto flex h-7 items-center gap-1 rounded-lg border border-line px-2.5 text-[12px] font-medium text-fg-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-fg"
              >
                Open in Confluence <ArrowUpRight size={13} />
              </button>
            </div>
            <h1 className="text-[26px] leading-[1.25] font-semibold tracking-[-0.03em] text-balance text-fg select-text">{page.title}</h1>
            {(page.author || page.updated) && (
              <div className="mt-3 flex items-center gap-2 text-[12.5px] text-fg-3">
                {page.author &&
                  (page.author.avatar ? (
                    <img src={page.author.avatar} alt="" className="size-5 rounded-full" />
                  ) : (
                    <UserAvatar name={page.author.name} size={20} hint={false} />
                  ))}
                {page.author && <span className="text-fg-2">{page.author.name}</span>}
                {page.updated && <span>· last changed {ago(page.updated)}</span>}
              </div>
            )}
            <div className="my-6 h-px bg-[var(--border)]" />
            <div className="prose-jira prose-confluence" dangerouslySetInnerHTML={{ __html: html }} />
          </motion.article>
        )}
      </div>
    </div>
  )
}
