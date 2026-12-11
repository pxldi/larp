// The Daily tab (`@daily`): yesterday and today on one calm page (shared/daily.mts). The daemon builds the data
// once a day and keeps it; the manager, when on, writes the plan at the top in one turn. Nothing polls, except
// while that plan is being written.
import { GitCommitHorizontal, GitPullRequest, RefreshCw, Sparkles, Zap } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { Daily, DailyPr, DailyTicket } from '../../../../shared/daily.mts'
import { localDay } from '../../../../shared/daily.mts'
import { useBoards } from '@/board/store'
import { openSettings } from '@/settings/store'
import { still } from './Reveal'
import { ReviewSection } from './ReviewQueue'
import type { Session } from '../../../../shared/protocol'

const clean = (e: Error): string => e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '')
const hhmm = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const longDay = (day: string): string => new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
/** The plan is written in one turn: a few seconds; past this the tab stops looking. */
const PLAN_WAIT_MS = 5 * 60_000
/** The first tickets in order; the rest behind "more", so Yesterday stays in reach. */
const TICKETS_SHOWN = 6

/** Seen today: Settings → Manager "open Daily on the first start of the day" opens it only before this. */
export const DAILY_SEEN = 'daily.seen'
export const dailySeenToday = (): boolean => localStorage.getItem(DAILY_SEEN) === localDay(Date.now())

function Section({ title, children, n }: { title: string; children: React.ReactNode; n?: number }) {
  return (
    <section className="mt-7 first:mt-0">
      <h2 className="mb-1.5 flex items-baseline gap-2 px-2 text-[11.5px] font-medium text-fg-3">
        {title}
        {n != null && <span className="text-fg-3/70 tabular-nums">{n}</span>}
      </h2>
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

function Ci({ pr }: { pr: DailyPr }) {
  if (!pr.ci) return null
  const { state, failing } = pr.ci
  const color = state === 'passed' ? 'text-[var(--ok-text)]' : state === 'failed' ? 'text-[var(--bad-text)]' : 'text-fg-3'
  return <span className={`shrink-0 text-[11px] ${color}`}>{state === 'passed' ? 'CI green' : state === 'failed' ? `CI failed${failing.length ? `: ${failing.slice(0, 2).join(', ')}` : ''}` : 'CI running'}</span>
}

// Yesterday's rows leave CI out: it is read once a day and would contradict Today's live state.
function PrRow({ pr, show, ci = true }: { pr: DailyPr; show: (id: string) => void; ci?: boolean }) {
  return (
    <Row onClick={() => window.larp.openExternal(pr.url)} data={{ 'data-daily-pr': String(pr.number) }}>
      <GitPullRequest size={12} className="shrink-0 translate-y-[2px] text-fg-3" />
      <span className="shrink-0 font-mono text-[11.5px] text-fg-2">#{pr.number}</span>
      <span className="min-w-0 flex-1 truncate text-fg">{pr.title ?? pr.sessionName}</span>
      {pr.did && <span className="shrink-0 text-[11px] text-fg-3">{pr.did}</span>}
      {pr.state === 'draft' && <span className="shrink-0 text-[11px] text-fg-3">draft</span>}
      {ci && <Ci pr={pr} />}
      <span
        role="link"
        tabIndex={-1}
        onClick={(e) => (e.stopPropagation(), show(pr.session))}
        className="shrink-0 max-w-[30%] truncate text-[11px] text-fg-3 hover:text-fg"
      >
        {pr.sessionName}
      </span>
    </Row>
  )
}

function TicketRow({ t, select }: { t: DailyTicket; select: (key: string) => void }) {
  return (
    <Row onClick={() => select(t.key)} data={{ 'data-daily-ticket': t.key }}>
      <span className="w-[76px] shrink-0 font-mono text-[11.5px] text-fg-2">{t.key}</span>
      <span className="min-w-0 flex-1 truncate text-fg">{t.summary}</span>
      {t.priority && <span className="shrink-0 text-[11px] text-fg-3">{t.priority}</span>}
      <span className="shrink-0 text-[11px] text-fg-3">{t.status}</span>
    </Row>
  )
}

function Plan({ d, busy, regenerate }: { d: Daily; busy: boolean; regenerate: () => void }) {
  if (d.planState === 'off' && !d.plan)
    return (
      <div data-daily-plan="off" className="rounded-xl border border-dashed border-line px-4 py-3 text-[12px] text-fg-3">
        With the manager on, a short plan for the day goes here.{' '}
        <button onClick={() => openSettings('manager')} className="text-fg-2 underline-offset-2 hover:text-fg hover:underline">
          Settings → Manager
        </button>
      </div>
    )
  const writing = d.planState === 'asked'
  return (
    <div data-daily-plan={writing ? 'asked' : d.plan ? 'ready' : 'none'} className="rounded-xl border border-line bg-surface px-4 py-3">
      <div className="flex items-center gap-2 text-[11.5px] font-medium text-fg-3">
        <Sparkles size={12} />
        <span className="flex-1">Plan for today</span>
        <button
          data-daily-regenerate=""
          onClick={regenerate}
          disabled={writing || busy}
          className="rounded-md px-1.5 py-0.5 text-[11px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40"
        >
          Regenerate
        </button>
      </div>
      {writing && !d.plan && <p className="mt-2 text-[12.5px] text-fg-3">The manager is writing it…</p>}
      {d.plan && d.plan.items.length > 0 && (
        <ol className={['mt-2 space-y-1.5', writing ? 'opacity-50' : ''].join(' ')}>
          {d.plan.items.map((it, i) => (
            <li key={i} className="flex gap-2.5 text-[13px] leading-snug">
              <span className="w-4 shrink-0 text-right text-fg-3 tabular-nums">{i + 1}</span>
              <span className="min-w-0">
                <span className="font-medium text-fg">{it.text}</span>
                {it.why && <span className="text-fg-2"> · {it.why}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
      {d.plan?.raw && <p className="mt-2 text-[12.5px] whitespace-pre-wrap text-fg-2">{d.plan.raw}</p>}
    </div>
  )
}

export function DailyPane({ onOpen, sessions = {} }: { onOpen: (id: string) => void; sessions?: Record<string, Session> }) {
  const boards = useBoards()
  const [d, setD] = useState<Daily | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [calm] = useState(still)
  const [allTickets, setAllTickets] = useState(false)
  const load = useCallback((p: Promise<Daily>) => {
    setBusy(true)
    p.then(
      (x) => (setD(x), setError(null)),
      (e: Error) => setError(clean(e))
    ).finally(() => setBusy(false))
  }, [])
  useEffect(() => {
    localStorage.setItem(DAILY_SEEN, localDay(Date.now()))
    load(window.larp.managerDaily(false))
  }, [load])
  // While the plan is being written: look every 3 s, for a few minutes at most.
  const asked = d?.planState === 'asked'
  useEffect(() => {
    if (!asked) return
    const end = Date.now() + PLAN_WAIT_MS
    const t = setInterval(() => {
      if (Date.now() > end) return clearInterval(t)
      void window.larp.managerDailyRead().then((x) => x && setD(x), () => {})
    }, 3000)
    return () => clearInterval(t)
  }, [asked])

  if (error && !d) return <div className="grid h-full place-items-center text-[12.5px] text-fg-3">Daily: {error}</div>
  if (!d) return null
  const select = (key: string): void => boards.select(key)
  const t = d.today
  const nothingToday = !t.inbox.length && !t.waiting.length && !t.stuck.length && !t.prs.length && !t.tickets.length
  const y = d.yesterday
  return (
    <div data-daily="" className="h-full overflow-y-auto bg-surface-2/30">
      <div className={['mx-auto max-w-[760px] px-8 pt-8 pb-16', calm ? '' : 'fade-in'].join(' ')}>
        <header className="mb-6 flex items-end gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-[20px] font-semibold tracking-tight text-fg">{longDay(d.day)}</h1>
            <p data-daily-updated="" className="mt-0.5 text-[11.5px] text-fg-3">
              Updated {hhmm(d.builtAt)}
            </p>
          </div>
          <button
            data-daily-refresh=""
            onClick={() => load(window.larp.managerDaily(true))}
            disabled={busy}
            className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2.5 text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-50"
          >
            <RefreshCw size={12} className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />
            Refresh
          </button>
        </header>

        <Plan d={d} busy={busy} regenerate={() => load(window.larp.managerDailyPlan())} />

        <h2 className="mt-9 mb-1 text-[15px] font-semibold text-fg">Today</h2>
        <div data-daily-today="" className="mt-3">
          <ReviewSection sessions={sessions} onOpen={onOpen} />
          {nothingToday && <p className="px-2 text-[12.5px] text-fg-3">Nothing waits on you.</p>}
          {t.inbox.length > 0 && (
            <Section title="Waiting at a prompt" n={t.inbox.length}>
              {t.inbox.map((i) => (
                <Row key={i.id} onClick={() => onOpen(i.id)} data={{ 'data-daily-inbox': i.id }}>
                  <span className="size-1.5 shrink-0 translate-y-[-1px] rounded-full bg-[var(--warn)]" />
                  <span className="shrink-0 font-medium text-fg">{i.name}</span>
                  <span className="min-w-0 flex-1 truncate text-fg-2">{[i.title, i.detail].filter(Boolean).join(' · ')}</span>
                </Row>
              ))}
            </Section>
          )}
          {t.stuck.length > 0 && (
            <Section title="Looks stuck" n={t.stuck.length}>
              {t.stuck.map((s) => (
                <Row key={s.id} onClick={() => onOpen(s.id)}>
                  <span className="shrink-0 font-medium text-fg">{s.key ?? s.name}</span>
                  <span className="min-w-0 flex-1 truncate text-fg-2">{s.text}</span>
                </Row>
              ))}
            </Section>
          )}
          {t.waiting.length > 0 && (
            <Section title="Your turn" n={t.waiting.length}>
              {t.waiting.map((s) => (
                <Row key={s.id} onClick={() => onOpen(s.id)} data={{ 'data-daily-waiting': s.id }}>
                  <span className="min-w-0 flex-1 truncate text-fg">{s.name}</span>
                  {s.key && <span className="shrink-0 font-mono text-[11px] text-fg-3">{s.key}</span>}
                </Row>
              ))}
            </Section>
          )}
          {t.prs.length > 0 && (
            <Section title="Open pull requests" n={t.prs.length}>
              {t.prs.map((p) => (
                <PrRow key={`${p.session}-${p.number}`} pr={p} show={onOpen} />
              ))}
            </Section>
          )}
          {t.tickets.length > 0 && (
            <Section title="Your tickets" n={t.tickets.length}>
              {(allTickets ? t.tickets : t.tickets.slice(0, TICKETS_SHOWN)).map((x) => (
                <TicketRow key={`${x.tracker}-${x.key}`} t={x} select={select} />
              ))}
              {!allTickets && t.tickets.length > TICKETS_SHOWN && (
                <button data-daily-more="" onClick={() => setAllTickets(true)} className="px-2 py-1 text-[12px] text-fg-3 transition-colors hover:text-fg">
                  {t.tickets.length - TICKETS_SHOWN} more
                </button>
              )}
            </Section>
          )}
        </div>

        <h2 className="mt-10 mb-1 text-[15px] font-semibold text-fg">
          Yesterday <span className="text-[12px] font-normal text-fg-3">{longDay(y.day)}</span>
        </h2>
        <div data-daily-yesterday="" className="mt-3">
          {!!d.auto?.length && (
            <Section title="Done on its own" n={d.auto.length}>
              <div data-daily-auto={d.auto.length}>
                {d.auto.map((a) => (
                  <Row key={a.id} onClick={a.session ? () => onOpen(a.session!) : undefined} data={{ 'data-daily-auto-item': a.rule }}>
                    <Zap size={12} className="shrink-0 translate-y-[2px] text-fg-3" />
                    <span className="shrink-0 text-[11px] text-fg-3 tabular-nums">{hhmm(a.at)}</span>
                    <span className={['max-w-[45%] shrink-0 truncate', a.undone ? 'text-fg-3 line-through' : 'text-fg'].join(' ')}>{a.what}</span>
                    <span className="min-w-0 flex-1 truncate text-fg-2">{a.answer ? `${a.why} → ${a.answer}` : a.why}</span>
                  </Row>
                ))}
              </div>
            </Section>
          )}
          {!y.groups.length && !y.tickets.length && !d.auto?.length && <p className="px-2 text-[12.5px] text-fg-3">No sessions, commits or tickets recorded.</p>}
          {y.groups.map((g) => (
            <Section key={g.project ?? 'other'} title={g.name}>
              <div data-daily-group={g.project ?? 'other'}>
                {g.sessions.map((s) => (
                  <Row key={s.id} onClick={() => onOpen(s.id)} data={{ 'data-daily-session': s.id }}>
                    <span className="max-w-[40%] shrink-0 truncate font-medium text-fg">{s.name}</span>
                    <span className="min-w-0 flex-1 truncate text-fg-2">{s.last ?? ''}</span>
                    <span className="shrink-0 text-[11px] text-fg-3 tabular-nums">
                      {s.turns} {s.turns === 1 ? 'turn' : 'turns'}
                    </span>
                  </Row>
                ))}
                {g.helpers.length > 0 && (
                  <Row>
                    <span className="min-w-0 flex-1 truncate text-[12px] text-fg-3">
                      {g.helpers.length} {g.helpers.length === 1 ? 'helper' : 'helpers'} finished: {g.helpers.map((h) => h.name).join(', ')}
                    </span>
                  </Row>
                )}
                {g.prs.map((p) => (
                  <PrRow key={`${p.session}-${p.number}`} pr={p} show={onOpen} ci={false} />
                ))}
                {g.commits.length > 0 && (
                  <div data-daily-commits={g.commits.length} className="px-2 pt-1">
                    <div className="flex items-center gap-1.5 text-[11.5px] text-fg-3">
                      <GitCommitHorizontal size={12} />
                      {g.commits.length} {g.commits.length === 1 ? 'commit' : 'commits'} in {[...new Set(g.commits.map((c) => c.repo))].join(', ')}
                    </div>
                    <ul className="mt-1 space-y-0.5 pl-[18px]">
                      {g.commits.slice(0, 6).map((c) => (
                        <li key={`${c.repo}-${c.hash}`} className="truncate text-[12px] text-fg-2">
                          <span className="font-mono text-[11px] text-fg-3">{c.hash}</span> {c.subject}
                        </li>
                      ))}
                      {g.commits.length > 6 && <li className="text-[11.5px] text-fg-3">and {g.commits.length - 6} more</li>}
                    </ul>
                  </div>
                )}
              </div>
            </Section>
          ))}
          {y.tickets.length > 0 && (
            <Section title="Tickets done or in review" n={y.tickets.length}>
              {y.tickets.map((x) => (
                <TicketRow key={`${x.tracker}-${x.key}`} t={x} select={select} />
              ))}
            </Section>
          )}
        </div>
      </div>
    </div>
  )
}
