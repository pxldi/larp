// The office: every session is a LARP blob at a desk, and what it does there shows what the session does.
// Poses are CSS animations keyed off one attribute per desk; a lead's walk to a helper is a Web Animation
// on its blob. React renders on session and transcript updates only, never per frame.
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion as m } from 'motion/react'
import type { Session } from '../../../../shared/protocol'
import { StatusIcon } from '@/components/StatusIcon'
import { Hint } from '@/components/ui/tooltip'
import { backgroundOf, groupOf, labelOf } from '@/lib/session'
import type { Group } from '@/lib/status.mts'
import { reducedMotion, usePref } from '@/lib/prefs'
import { useTranscript } from '@/lib/transcripts'
import { useShown } from '@/lib/shown'
import { currentTool, doing, fit, poseOf, POSE_WORDS, seating, visitsIn, type Pose } from './plan.mts'
import { BlobFigure, kindOf } from './figure'
import { Pan } from './pan'
import { FADE, MOVE, quiet } from '@/lib/viewmotion.mts'

const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1)
import { Walker } from './walker'
import './office.css'

/** The smallest desk; below it the floor gets bigger than the pane and is dragged around. */
const SMALL = 150

/** A desk or a group of desks coming and going; `custom` is whether it does so at once. */
const ARRIVE = {
  in: { opacity: 1, scale: 1, transition: FADE },
  out: (now: boolean) => (now ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.92, transition: FADE })
}

export function Office({ sessions, online, onOpen }: { sessions: Record<string, Session>; online: boolean | null; onOpen: (id: string) => void }) {
  const list = useMemo(() => Object.values(sessions).filter((s) => !s.manager), [sessions])
  const seats = useMemo(() => seating(list), [list])
  const root = useRef<HTMLDivElement>(null)
  const floor = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const hidden = useHidden(root)
  const motion = usePref('motion')
  // Zen keeps the office still too: nobody walks, every pose is a picture.
  const zen = usePref('zen')
  const still = useMemo(() => zen || reducedMotion(), [motion, zen])
  const walker = useMemo(() => new Walker(), [])
  useEffect(() => walker.setStill(still), [walker, still])
  useEffect(() => walker.setPaused(hidden), [walker, hidden])
  useEffect(() => () => walker.stop(), [walker])

  const desks = seats.pods.reduce((n, p) => n + p.desks.length, 0)
  useEffect(() => {
    if (floor.current && world.current) return new Pan(floor.current, world.current).attach()
  }, [])
  // The desk size follows the floor and the head count, set straight on the elements (no re-render on resize).
  // When even the smallest desks do not fit, the world grows in both directions, as wide as it is tall in the
  // floor's proportions, and the floor is dragged around.
  useEffect(() => {
    const el = floor.current
    if (!el) return
    const size = (): void => {
      const pods = seats.pods.map((p) => ({ n: p.desks.length, team: !!p.lead }))
      if (seats.away) pods.push({ n: 0.5, team: false })
      const w = el.clientWidth - 36
      const h = el.clientHeight - 36
      const d = fit(pods, w, h, { small: SMALL })
      root.current?.style.setProperty('--desk', `${d}px`)
      let width = el.clientWidth
      if (d === SMALL && h > 0) {
        const n = pods.reduce((a, p) => a + p.n, 0)
        const cellW = d + 18
        const cellH = d * 0.85 + 22 + 18
        const cols = Math.ceil(Math.sqrt((n * cellH * w) / (cellW * h)))
        width = Math.max(width, cols * cellW + 36 + 30)
      }
      world.current?.style.setProperty('width', `${width}px`)
    }
    size()
    const ro = new ResizeObserver(size)
    ro.observe(el)
    return () => ro.disconnect()
  }, [seats])

  // Desks and groups that come, go or move to another place fade and slide there. Sessions come and go on their
  // own, so zen shows the new seating at once, as does an office nobody looks at. Measured only when the seating
  // changes, not on every update of a session. The group keeps the desks of two offices (two panes) apart.
  const group = useId()
  const now = hidden || quiet(zen)
  const seated = seats.pods.map((p) => p.desks.join(',')).join('|') + `|${seats.away}`
  const move = now ? { duration: 0 } : MOVE

  const counts = useMemo(() => {
    const c: Record<Group, number> = { working: 0, attention: 0, waiting: 0, held: 0, stopped: 0 }
    for (const s of list) if (!s.archived) c[groupOf(s)]++
    return c
  }, [list])

  return (
    <div ref={root} className="office" data-paused={hidden ? '' : undefined} data-still={still ? '' : undefined}>
      <Wall counts={counts} />
      <div ref={floor} className="o-floor">
        <div ref={world} className="o-world">
          {!desks && online === true && <div className="o-empty">Nobody is in yet. Start a session and it gets a desk.</div>}
          {!desks && online === false && <div className="o-empty">The daemon is not running, so nobody is in.</div>}
          <LayoutGroup id={group}>
          <AnimatePresence initial={false} mode="popLayout" custom={now}>
          {seats.pods.map((p) => (
            // Keyed by its lead (or as the one loose group), so a group keeps its element when its first desk changes.
            <m.div
              key={p.lead ?? 'loose'}
              layout="position"
              layoutDependency={seated}
              transition={{ layout: move }}
              custom={now}
              variants={ARRIVE}
              initial={now ? false : 'out'}
              animate="in"
              exit="out"
              className="o-pod"
              data-team={p.lead ? '' : undefined}
            >
              <AnimatePresence initial={false} mode="popLayout" custom={now}>
              {p.desks.map((id) => (
                <m.div
                  key={id}
                  layoutId={id}
                  layout="position"
                  layoutDependency={seated}
                  transition={{ layout: move }}
                  custom={now}
                  variants={ARRIVE}
                  initial={now ? false : 'out'}
                  animate="in"
                  exit="out"
                  className="o-seat"
                >
                  <Desk s={sessions[id]} all={list} live={!hidden} walker={walker} onOpen={onOpen} />
                </m.div>
              ))}
              </AnimatePresence>
            </m.div>
          ))}
          </AnimatePresence>
          </LayoutGroup>
          {seats.away > 0 && <CoatRack n={seats.away} />}
        </div>
      </div>
    </div>
  )
}

/** Hidden while the window is hidden, the office is scrolled out of view, or its tab is one its pane keeps hidden. */
function useHidden(root: React.RefObject<HTMLDivElement | null>): boolean {
  const shown = useShown()
  const [doc, setDoc] = useState(document.hidden)
  const [out, setOut] = useState(false)
  useEffect(() => {
    const f = (): void => setDoc(document.hidden)
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [])
  useEffect(() => {
    const el = root.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => setOut(!e.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [root])
  return doc || out || !shown
}

const desync = (id: string): string => {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0
  return `${-(Math.abs(h) % 5000)}ms`
}

/** A pose stays at least this long, so a batch of transcript lines does not flicker through poses. */
const DWELL = 1500

function useDwell(pose: Pose): Pose {
  const [shown, setShown] = useState(pose)
  const since = useRef(Date.now())
  useEffect(() => {
    if (pose === shown) return
    const left = DWELL - (Date.now() - since.current)
    const go = (): void => {
      since.current = Date.now()
      setShown(pose)
    }
    if (left <= 0) return go()
    const t = setTimeout(go, left)
    return () => clearTimeout(t)
  }, [pose, shown])
  return shown
}

type Tool = ReturnType<typeof currentTool>

const Desk = memo(function Desk({
  s,
  all,
  live,
  walker,
  onOpen
}: {
  s: Session
  all: Session[]
  live: boolean
  walker: Walker
  onOpen: (id: string) => void
}) {
  const group = groupOf(s)
  const [tool, setTool] = useState<Tool>(null)
  // Only a session at work has a tool to show; its transcript is followed while the office is in view.
  const follow = live && s.running && group === 'working'
  const leads = all.some((x) => x.parent === s.id)
  const pose = useDwell(poseOf(s, group, follow ? (tool?.tool ?? null) : null))
  const kind = kindOf(s, leads)
  const name = s.key ?? s.name
  const words = follow && tool && pose !== 'hand' ? doing(tool) : pose === 'wait' && group === 'held' ? cap(labelOf(s)) : POSE_WORDS[pose]
  const lead = s.parent ? all.find((x) => x.id === s.parent) : undefined
  const helpers = leads ? all.filter((x) => x.parent === s.id && !x.archived).length : 0
  const ask = pose === 'hand' ? (s.ask?.title ?? s.ask?.question ?? s.asking?.question ?? null) : pose === 'ask' ? (s.asking?.question ?? null) : null
  const label = (
    <span className="block">
      <span className="block font-medium">{name}</span>
      <span className="block opacity-80">
        {words}
        {ask ? `: ${ask.length > 80 ? `${ask.slice(0, 79)}…` : ask}` : ''}
      </span>
      {lead && <span className="block opacity-60">Helper of {lead.key ?? lead.name}</span>}
      {helpers > 0 && <span className="block opacity-60">{helpers === 1 ? '1 helper' : `${helpers} helpers`}</span>}
    </span>
  )
  return (
    <>
      {follow && <Follow id={s.id} lead={leads ? s.id : null} all={all} walker={walker} onTool={setTool} />}
      <Hint label={label} side="top">
        <button
          // With a cleanup, so a desk on its way out (the office fades it) does not take the new desk's place.
          ref={(el) => {
            if (!el) return
            walker.desk(s.id, el)
            return () => walker.undesk(s.id, el)
          }}
          type="button"
          aria-label={`${name}: ${words}`}
          data-pose={pose}
          data-group={group}
          data-session={s.id}
          className="o-desk"
          style={{ '--d': desync(s.id) } as React.CSSProperties}
          onClick={() => onOpen(s.id)}
        >
          <BlobFigure kind={kind} walker={walker} id={s.id} />
          <span className="o-name">
            <StatusIcon group={group} size={11} background={backgroundOf(s) > 0} />
            <span>{name}</span>
          </span>
        </button>
      </Hint>
    </>
  )
})

/** Follows one session's transcript: the tool it runs now, and for a lead the helpers it turns to. */
function Follow({
  id,
  lead,
  all,
  walker,
  onTool
}: {
  id: string
  lead: string | null
  all: Session[]
  walker: Walker
  onTool: (t: Tool) => void
}) {
  const items = useTranscript(id)
  const tool = useMemo(() => currentTool(items), [items])
  useEffect(() => onTool(tool), [tool, onTool])
  useEffect(() => () => onTool(null), [onTool])
  const seen = useRef(new Set<string>())
  useEffect(() => {
    if (!lead) return
    for (const h of visitsIn(items, lead, all, seen.current, Date.now())) walker.visit(lead, h)
  }, [items, lead, all, walker])
  return null
}

/** The back wall: windows, a clock that keeps the time on its own, and who is doing what. */
function Wall({ counts }: { counts: Record<Group, number> }) {
  const [t, setT] = useState(() => new Date())
  // The hands keep time by running. In a tab kept hidden they stood still, so they start again from the time now.
  const shown = useShown()
  const was = useRef(shown)
  useEffect(() => {
    if (shown && !was.current) setT(new Date())
    was.current = shown
  }, [shown])
  const sec = t.getMinutes() * 60 + t.getSeconds()
  const min = (sec / 3600) * 360
  const hour = (((t.getHours() % 12) * 3600 + sec) / 43200) * 360
  return (
    <div className="o-wall">
      <div className="o-window">
        <span className="o-cloud" style={{ left: 8 }} />
        <span className="o-cloud" style={{ left: 40, top: 22, animationDelay: '-19s' }} />
      </div>
      <div className="o-clock" aria-hidden>
        <span key={`h${t.getTime()}`} className="o-hand" style={{ height: 8, width: 2.5, '--a': `${hour}deg`, '--t': '43200s' } as React.CSSProperties} />
        <span key={`m${t.getTime()}`} className="o-hand" style={{ height: 13, width: 1.5, opacity: 0.8, '--a': `${min}deg`, '--t': '3600s' } as React.CSSProperties} />
        <span className="absolute top-1/2 left-1/2 size-1 -translate-1/2 rounded-full bg-fg" />
      </div>
      <div className="o-window">
        <span className="o-cloud" style={{ left: 24, top: 14, animationDelay: '-8s' }} />
      </div>
      <div className="o-legend">
        {(['working', 'held', 'attention', 'waiting'] as const).map(
          (g) =>
            counts[g] > 0 && (
              <span key={g} className="flex items-center gap-1.5">
                <StatusIcon group={g} size={11} />
                {counts[g]} {g === 'working' ? 'working' : g === 'held' ? 'waiting on helpers or agents' : g === 'attention' ? 'need you' : 'your turn'}
              </span>
            )
        )}
      </div>
    </div>
  )
}

/** Where the coats of stopped sessions that got no desk hang. */
function CoatRack({ n }: { n: number }) {
  return (
    <div className="flex flex-col items-center justify-end self-end text-[11.5px] text-fg-3" style={{ width: 'calc(var(--desk) * 0.5)' }}>
      <svg viewBox="0 0 60 90" className="w-[46px]" aria-hidden>
        <ellipse cx="30" cy="86" rx="18" ry="3" fill="var(--o-shadow)" />
        <rect x="28" y="8" width="4" height="78" rx="2" fill="var(--o-chair-dark)" />
        <rect x="18" y="83" width="24" height="4" rx="2" fill="var(--o-chair-dark)" />
        <path d="M30 12 l-12 6 M30 12 l12 6" stroke="var(--o-chair-dark)" strokeWidth="3" strokeLinecap="round" />
        <path d="M14 18 q-4 22 2 34 l12 0 q2 -18 -6 -34 z" fill="var(--accent)" opacity="0.75" />
        {n > 1 && <path d="M46 18 q4 22 -2 30 l-10 0 q-2 -16 6 -30 z" fill="var(--blue)" opacity="0.7" />}
      </svg>
      <span className="mt-1 whitespace-nowrap">{n} gone home</span>
    </div>
  )
}
