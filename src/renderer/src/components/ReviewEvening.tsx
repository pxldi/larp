// The end-of-day report (`@evening`, shared/review-queue.mts Evening): what got done today, what is still open, what
// waits for review and today's cost, from LARP's own data. With the manager on, one turn writes a short summary and
// tomorrow's three priorities at the top; tomorrow's Daily plan starts from them. Nothing polls, except while that
// summary is being written. EveningTimer opens it once a day at the time set in Settings → Review.
import { Check, CircleDot, GitMerge, Hourglass, MessageSquareWarning, Moon, RefreshCw, Sparkles, Ticket } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { type Evening, eveningDue, msUntil } from '../../../../shared/review-queue.mts'
import { localDay } from '../../../../shared/daily.mts'
import { openSettings } from '@/settings/store'
import { REVIEW_SETTINGS_EVENT } from '@/settings/review'
import { DAILY, EVENING } from '@/lib/layout'
import { wantReviewFocus } from '@/lib/reviewqueue'
import { still } from './Reveal'

const clean = (e: Error): string => e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '')
const hhmm = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const longDay = (day: string): string => new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
const SUMMARY_WAIT_MS = 10 * 60_000
/** Opened today (by hand or on its own): the timer does not open it again. */
export const EVENING_SEEN = 'evening.seen'
const tokensText = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

function Section({ title, n, children, data }: { title: string; n?: number; children: React.ReactNode; data?: string }) {
  return (
    <section data-evening-section={data} className="mt-6 first:mt-0">
      <h3 className="mb-1.5 flex items-baseline gap-2 px-2 text-[11.5px] font-medium text-fg-3">
        {title}
        {n != null && <span className="text-fg-3/70 tabular-nums">{n}</span>}
      </h3>
      {children}
    </section>
  )
}

function Row({ onClick, children, data }: { onClick?: () => void; children: React.ReactNode; data?: Record<string, string> }) {
  const cls = 'flex w-full min-w-0 items-baseline gap-2.5 rounded-lg px-2 py-1.5 text-left text-[12.5px]'
  return onClick ? (
    <button {...data} onClick={onClick} className={`${cls} transition-colors hover:bg-surface-2`}>
      {children}
    </button>
  ) : (
    <div {...data} className={cls}>
      {children}
    </div>
  )
}

function Summary({ e, busy, regenerate }: { e: Evening; busy: boolean; regenerate: () => void }) {
  if (e.summaryState === 'off' && !e.summary)
    return (
      <div data-evening-summary="off" className="rounded-xl border border-dashed border-line px-4 py-3 text-[12px] text-fg-3">
        With the manager on, a short summary and tomorrow&apos;s three priorities go here.{' '}
        <button onClick={() => openSettings('manager')} className="text-fg-2 underline-offset-2 hover:text-fg hover:underline">
          Settings → Manager
        </button>
      </div>
    )
  const writing = e.summaryState === 'asked'
  const s = e.summary
  return (
    <div data-evening-summary={writing ? 'asked' : s ? 'ready' : 'none'} className="rounded-xl border border-line bg-surface px-4 py-3">
      <div className="flex items-center gap-2 text-[11.5px] font-medium text-fg-3">
        <Sparkles size={12} />
        <span className="flex-1">Summary</span>
        <button
          data-evening-regenerate=""
          onClick={regenerate}
          disabled={writing || busy}
          className="rounded-md px-1.5 py-0.5 text-[11px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40"
        >
          Regenerate
        </button>
      </div>
      {writing && !s && <p className="mt-2 text-[12.5px] text-fg-3">The manager is writing it…</p>}
      {s?.text && <p className={['mt-2 text-[13px] leading-relaxed text-fg', writing ? 'opacity-50' : ''].join(' ')}>{s.text}</p>}
      {!!s?.priorities.length && (
        <>
          <div className="mt-3 text-[11.5px] font-medium text-fg-3">Tomorrow</div>
          <ol data-evening-priorities={s.priorities.length} className={['mt-1.5 space-y-1.5', writing ? 'opacity-50' : ''].join(' ')}>
            {s.priorities.map((p, i) => (
              <li key={i} className="flex gap-2.5 text-[13px] leading-snug">
                <span className="w-4 shrink-0 text-right text-fg-3 tabular-nums">{i + 1}</span>
                <span className="min-w-0">
                  <span className="font-medium text-fg">{p.text}</span>
                  {p.why && <span className="text-fg-2"> · {p.why}</span>}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
      {s?.raw && <p className="mt-2 text-[12.5px] whitespace-pre-wrap text-fg-2">{s.raw}</p>}
    </div>
  )
}

export function EveningPane({ onOpen }: { onOpen: (id: string) => void }) {
  const [e, setE] = useState<Evening | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [calm] = useState(still)
  const load = useCallback((p: Promise<Evening>) => {
    setBusy(true)
    p.then(
      (x) => (setE(x), setError(null)),
      (err: Error) => setError(clean(err))
    ).finally(() => setBusy(false))
  }, [])
  useEffect(() => {
    localStorage.setItem(EVENING_SEEN, localDay(Date.now()))
    load(window.reviewQueue.evening(false))
  }, [load])
  const asked = e?.summaryState === 'asked'
  useEffect(() => {
    if (!asked) return
    const end = Date.now() + SUMMARY_WAIT_MS
    const t = setInterval(() => {
      if (Date.now() > end) return clearInterval(t)
      void window.reviewQueue.eveningRead().then((x) => x && setE(x), () => {})
    }, 3000)
    return () => clearInterval(t)
  }, [asked])

  if (error && !e) return <div className="grid h-full place-items-center text-[12.5px] text-fg-3">End of day: {error}</div>
  if (!e) return null
  const d = e.done
  const o = e.open
  const nothingDone = !d.accepted.length && !d.merged.length && !d.tickets.length && !d.sentBack && !d.discarded
  const nothingOpen = !o.running.length && !o.waiting.length && !o.stuck.length
  const review = (): void => (onOpen(DAILY), wantReviewFocus())
  return (
    <div data-evening="" className="h-full overflow-y-auto bg-surface-2/30">
      <div className={['mx-auto max-w-[760px] px-8 pt-8 pb-16', calm ? '' : 'fade-in'].join(' ')}>
        <header className="mb-6 flex items-end gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-2 text-[20px] font-semibold tracking-tight text-fg">
              <Moon size={17} className="text-fg-3" />
              End of day
            </h1>
            <p data-evening-updated="" className="mt-0.5 text-[11.5px] text-fg-3">
              {longDay(e.day)} · updated {hhmm(e.builtAt)}
            </p>
          </div>
          <button
            data-evening-refresh=""
            onClick={() => load(window.reviewQueue.evening(true))}
            disabled={busy}
            className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2.5 text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-50"
          >
            <RefreshCw size={12} className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />
            Refresh
          </button>
        </header>

        <Summary e={e} busy={busy} regenerate={() => load(window.reviewQueue.eveningSummary())} />

        <div className="mt-6 grid grid-cols-3 gap-2" data-evening-figures="">
          {[
            { n: d.accepted.length + d.merged.length + d.tickets.length, label: 'done' },
            { n: e.review.length, label: 'to review' },
            { n: o.waiting.length + o.stuck.length + o.running.length, label: 'open' }
          ].map((x) => (
            <div key={x.label} className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
              <div className="text-[18px] font-semibold text-fg tabular-nums">{x.n}</div>
              <div className="text-[11.5px] text-fg-3">{x.label}</div>
            </div>
          ))}
        </div>

        <h2 className="mt-9 mb-1 text-[15px] font-semibold text-fg">Done today</h2>
        <div data-evening-done="" className="mt-3">
          {nothingDone && <p className="px-2 text-[12.5px] text-fg-3">Nothing accepted, merged or moved today.</p>}
          {d.accepted.length > 0 && (
            <Section title="Accepted" n={d.accepted.length} data="accepted">
              {d.accepted.map((a) => (
                <Row key={`${a.id}-${a.at}`} onClick={() => onOpen(a.id)} data={{ 'data-evening-accepted': a.id }}>
                  <Check size={12} className="shrink-0 translate-y-[2px] text-[var(--ok-text)]" />
                  <span className="min-w-0 flex-1 truncate text-fg">{a.name}</span>
                  {a.key && a.key !== a.name && <span className="shrink-0 font-mono text-[11px] text-fg-3">{a.key}</span>}
                  <span className="shrink-0 text-[11px] text-fg-3 tabular-nums">{hhmm(a.at)}</span>
                </Row>
              ))}
            </Section>
          )}
          {d.merged.length > 0 && (
            <Section title="Merged" n={d.merged.length} data="merged">
              {d.merged.map((p) => (
                <Row key={`${p.session}-${p.number}`} onClick={() => window.larp.openExternal(p.url)} data={{ 'data-evening-merged': String(p.number) }}>
                  <GitMerge size={12} className="shrink-0 translate-y-[2px] text-fg-3" />
                  <span className="shrink-0 font-mono text-[11.5px] text-fg-2">#{p.number}</span>
                  <span className="min-w-0 flex-1 truncate text-fg">{p.title ?? p.sessionName}</span>
                  <span className="max-w-[30%] shrink-0 truncate text-[11px] text-fg-3">{p.sessionName}</span>
                </Row>
              ))}
            </Section>
          )}
          {d.tickets.length > 0 && (
            <Section title="Tickets moved" n={d.tickets.length} data="tickets">
              {d.tickets.map((t) => (
                <Row key={`${t.tracker}-${t.key}`} data={{ 'data-evening-ticket': t.key }}>
                  <Ticket size={12} className="shrink-0 translate-y-[2px] text-fg-3" />
                  <span className="w-[76px] shrink-0 font-mono text-[11.5px] text-fg-2">{t.key}</span>
                  <span className="min-w-0 flex-1 truncate text-fg">{t.summary}</span>
                  <span className="shrink-0 text-[11px] text-fg-3">→ {t.status}</span>
                </Row>
              ))}
            </Section>
          )}
          {(d.sentBack > 0 || d.discarded > 0) && (
            <p className="mt-3 px-2 text-[11.5px] text-fg-3">
              {[d.sentBack ? `${d.sentBack} sent back for more work` : '', d.discarded ? `${d.discarded} discarded` : ''].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>

        <h2 className="mt-9 mb-1 text-[15px] font-semibold text-fg">Still open</h2>
        <div data-evening-open="" className="mt-3">
          {e.review.length > 0 && (
            <Section title="Waits for your review" n={e.review.length} data="review">
              {e.review.map((r) => (
                <Row key={r.id} onClick={review} data={{ 'data-evening-review': r.id }}>
                  <CircleDot size={12} className="shrink-0 translate-y-[2px] text-fg-3" />
                  <span className="min-w-0 flex-1 truncate text-fg">{r.name}</span>
                  {r.key && r.key !== r.name && <span className="shrink-0 font-mono text-[11px] text-fg-3">{r.key}</span>}
                </Row>
              ))}
            </Section>
          )}
          {nothingOpen && !e.review.length && <p className="px-2 text-[12.5px] text-fg-3">Nothing open. Good night.</p>}
          {o.waiting.length > 0 && (
            <Section title="Waiting on you" n={o.waiting.length} data="waiting">
              {o.waiting.map((w) => (
                <Row key={w.id} onClick={() => onOpen(w.id)} data={{ 'data-evening-waiting': w.id }}>
                  <MessageSquareWarning size={12} className="shrink-0 translate-y-[2px] text-[var(--warn-text)]" />
                  <span className="shrink-0 font-medium text-fg">{w.name}</span>
                  <span className="min-w-0 flex-1 truncate text-fg-2">{w.why}</span>
                </Row>
              ))}
            </Section>
          )}
          {o.stuck.length > 0 && (
            <Section title="Looks stuck" n={o.stuck.length} data="stuck">
              {o.stuck.map((s) => (
                <Row key={s.id} onClick={() => onOpen(s.id)}>
                  <Hourglass size={12} className="shrink-0 translate-y-[2px] text-[var(--warn-text)]" />
                  <span className="shrink-0 font-medium text-fg">{s.name}</span>
                  <span className="min-w-0 flex-1 truncate text-fg-2">{s.text}</span>
                </Row>
              ))}
            </Section>
          )}
          {o.running.length > 0 && (
            <Section title="Still working" n={o.running.length} data="running">
              {o.running.map((r) => (
                <Row key={r.id} onClick={() => onOpen(r.id)} data={{ 'data-evening-running': r.id }}>
                  <span className="size-1.5 shrink-0 translate-y-[-1px] rounded-full bg-[var(--ok)]" />
                  <span className="min-w-0 flex-1 truncate text-fg">{r.name}</span>
                </Row>
              ))}
            </Section>
          )}
        </div>

        <div data-evening-cost="" className="mt-9 flex items-baseline gap-2 border-t border-line px-2 pt-4 text-[12px] text-fg-3">
          <span className="font-medium text-fg-2">Cost today</span>
          {e.cost ? (
            <span className="tabular-nums">
              about ${e.cost.usd.toFixed(2)} · {tokensText(e.cost.tokens)} tokens <span className="text-fg-3/70">(estimate at API prices)</span>
            </span>
          ) : (
            <span>not known</span>
          )}
        </div>
      </div>
    </div>
  )
}

/** Opens the report once a day at the time set in Settings → Review, or at the first start after it. */
export function EveningTimer({ onShow }: { onShow: (id: string) => void }) {
  const [at, setAt] = useState<string | null>(null)
  useEffect(() => {
    const read = (): void => void window.reviewQueue.settings().then((s) => setAt(s.eveningAt), () => {})
    read()
    window.addEventListener(REVIEW_SETTINGS_EVENT, read)
    return () => window.removeEventListener(REVIEW_SETTINGS_EVENT, read)
  }, [])
  useEffect(() => {
    if (!at) return
    let t: ReturnType<typeof setTimeout>
    const tick = (): void => {
      if (eveningDue(at, Date.now(), localStorage.getItem(EVENING_SEEN))) {
        localStorage.setItem(EVENING_SEEN, localDay(Date.now()))
        onShow(EVENING)
      }
      t = setTimeout(tick, Math.min(msUntil(at, Date.now()) + 500, 6 * 3600_000))
    }
    tick()
    return () => clearTimeout(t)
  }, [at, onShow])
  return null
}
