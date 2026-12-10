// The Forge panel on the renderer's side: asking main for a session's pull request and pipelines while the panel
// shows, and the pipeline dots on tabs and board cards. Main says when to ask again (faster while a pipeline
// runs, slower when the rate limit runs low); nothing is asked while the window is hidden.
import { useShown } from './shown'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { DotStatus, ForgeJob, ForgeLog, ForgeView } from '../../../../shared/forge.mts'
import type { Session } from '../../../../shared/protocol'
import { getPref, onPrefs } from './prefs'

/** Whether the window is visible and the tab this sits in is not one its pane keeps hidden. */
function useVisible(): boolean {
  const shown = useShown()
  const [v, setV] = useState(() => document.visibilityState === 'visible')
  useEffect(() => {
    const h = (): void => setV(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', h)
    return () => document.removeEventListener('visibilitychange', h)
  }, [])
  return v && shown
}

/**
 * The session's forge view, asked for when the panel mounts, again when main says, and at once on `again()`.
 * Unmounting (the panel hidden or on another tab) or a hidden window stops it.
 */
export function useForgeView(s: Session): { view: ForgeView | null; at: number | null; busy: boolean; again: () => void; tick: number } {
  const [view, setView] = useState<ForgeView | null>(null)
  const [at, setAt] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [n, setN] = useState(0)
  const handled = useRef(0)
  const [tick, setTick] = useState(0)
  const visible = useVisible()
  useEffect(() => {
    if (!visible) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // The first run after a Refresh click looks at everything again; the timer's runs, a session switch and the panel
    // showing again use main's caches.
    let fresh = n !== handled.current
    handled.current = n
    const run = async (): Promise<void> => {
      setBusy(true)
      const v = await window.forge.view(s.id, fresh).catch(
        (e: Error): ForgeView => ({
          where: null,
          branch: null,
          problem: 'error',
          hint: e.message,
          change: null,
          pipelines: [],
          can: { retryPipeline: false, cancelPipeline: false, retryJob: false, cancelJob: false },
          nextMs: 60_000,
          rate: null
        })
      )
      fresh = false
      if (!live) return
      setBusy(false)
      setView(v)
      setAt(Date.now())
      setTick((t) => t + 1)
      timer = setTimeout(run, v.nextMs)
    }
    void run()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [s.id, s.branch, visible, n])
  return { view, at, busy, again: () => setN((x) => x + 1), tick }
}

/** A pipeline's jobs while it is open: again on every `tick` of the view while it runs, and once more when its state changes. */
export function useJobs(session: string, pipeline: number | null, tick: number, status: string): { jobs: ForgeJob[] | null; error: string | null } {
  const [jobs, setJobs] = useState<ForgeJob[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const live = status === 'running' || status === 'pending'
  useEffect(() => {
    if (pipeline == null) return
    let on = true
    window.forge.jobs(session, pipeline).then(
      (j) => {
        if (!on) return
        setJobs(j)
        setError(null)
      },
      (e: Error) => on && setError(e.message)
    )
    return () => void (on = false)
  }, [session, pipeline, live ? tick : -1, status])
  return { jobs, error }
}

/** How often an open log of a running job is read again. */
const TAIL_MS = 3000

/** A job's log; read again every few seconds while the job runs, and when `again` changes (its state). */
export function useJobLog(session: string, job: number, again: string): { log: ForgeLog | null; error: string | null } {
  const [log, setLog] = useState<ForgeLog | null>(null)
  const [error, setError] = useState<string | null>(null)
  const visible = useVisible()
  useEffect(() => {
    if (!visible) return
    let on = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = async (): Promise<void> => {
      try {
        const l = await window.forge.log(session, job)
        if (!on) return
        setLog(l)
        setError(null)
        if (!l.done) timer = setTimeout(run, l.pending ? 10_000 : TAIL_MS)
      } catch (e) {
        if (!on) return
        setError((e as Error).message)
        timer = setTimeout(run, 15_000)
      }
    }
    void run()
    return () => {
      on = false
      clearTimeout(timer)
    }
  }, [session, job, again, visible])
  return { log, error }
}

/** A clock that ticks every second while `on`. */
export function useNow(want: boolean): number {
  // Not in a tab kept hidden.
  const shown = useShown()
  const on = want && shown
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [on])
  return now
}

// ---- Dots on tabs and board cards

let dots: Record<string, DotStatus> = {}
const subs = new Set<() => void>()
const emit = (): void => subs.forEach((f) => f())

/** Sessions worth asking about: running or not, a branch other than the trunk, not archived. */
const TRUNK = new Set(['main', 'master', 'develop', 'trunk'])
const asks = (s: Session): boolean => !!s.branch && !TRUNK.has(s.branch) && !s.archived

/**
 * Asks main for the dots of the sessions on a branch: every minute, every 20 s while one runs, never while the
 * window is hidden or the Settings switch is off. Main asks each forge once per repository and branch.
 */
export function useForgeDotsPoller(sessions: Record<string, Session>): void {
  const ids = Object.values(sessions)
    .filter(asks)
    .map((s) => s.id)
    .sort()
    .join(' ')
  const [on, setOn] = useState(() => getPref('forge.dots'))
  useEffect(() => onPrefs((k) => k === 'forge.dots' && setOn(getPref('forge.dots'))), [])
  const visible = useVisible()
  useEffect(() => {
    if (!on || !visible || !ids) {
      if (!on && Object.keys(dots).length) {
        dots = {}
        emit()
      }
      return
    }
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = async (): Promise<void> => {
      const d = await window.forge.dots(ids.split(' ')).catch(() => null)
      if (!live) return
      if (d && JSON.stringify(d) !== JSON.stringify(dots)) {
        dots = d
        emit()
      }
      timer = setTimeout(run, Object.values(dots).includes('running') ? 20_000 : 60_000)
    }
    void run()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [ids, on, visible])
}

/** The pipeline dot of a session, or null. */
export function useForgeDot(session: string | null | undefined): DotStatus | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => (session ? (dots[session] ?? null) : null)
  )
}
