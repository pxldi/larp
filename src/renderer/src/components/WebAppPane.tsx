// A pinned web app as a pane's content: its page over the whole pane, laid there the way the side panel's browser
// lays its pages (side/Browser.tsx), a loading line, and a note in its place when it did not load.
import { appPageId } from '../../../../shared/webapps.mts'
import { usePageState } from '@/lib/browser'
import { useWebApps } from '@/lib/webapps'
import { useArrival } from './Expand'
import { PageHost, why } from './side/Browser'

/** Not a daemon session: main never closes these pages with one. */
const APPS = '@apps'

export function WebAppPane({ id }: { id: string }) {
  const apps = useWebApps()
  const app = apps?.find((a) => a.id === id)
  const pageId = appPageId(id)
  const ps = usePageState(pageId)
  const arrival = useArrival(!!ps?.error)
  if (!apps) return null
  if (!app) return <div className="grid h-full place-items-center text-[12.5px] text-fg-3">This web app was removed.</div>
  return (
    <div data-webapp={id} className="flex h-full min-h-0 flex-col bg-surface">
      {/* Above the page, since the page is a native view that would cover anything drawn over it. */}
      <div className="relative h-0.5 shrink-0 overflow-hidden">
        {ps?.loading && !ps.error && <div data-page-loading className="page-loading h-full w-1/3 bg-brand" />}
      </div>
      <div className="relative min-h-0 flex-1">
      {!ps?.error && <PageHost key={pageId} session={APPS} page={{ id: pageId, url: app.url, title: app.name }} />}
      {ps?.error && (
        // Fades in where the page was; in zen it is just there, unless the user just asked for it (Try again).
        <div data-page-failed className={['grid h-full place-items-center p-6', arrival ?? ''].join(' ')}>
          <div className="max-w-[340px] text-center">
            <p className="text-[13px] text-fg-2">{why(ps.error.code, ps.error.text, ps.error.url || app.url)}</p>
            <div className="mt-4 flex justify-center gap-2">
              <button
                onClick={() => window.pages.go(pageId, 'reload')}
                className="h-7 rounded-md border border-line px-3 text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                Try again
              </button>
              <button
                onClick={() => window.pages.external(ps.error?.url || app.url)}
                className="h-7 rounded-md px-3 text-[12px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                Open in your browser
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  )
}
