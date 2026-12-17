// The board's panes inside Atlas ADE's layout: a tracker's board, the ticket in focus, Confluence pages.
// Plus what belongs to the boards once, wherever they are shown: hover previews, confetti.
import { useShown } from '@/lib/shown'
import { getPref, reducedMotion } from '@/lib/prefs'
import { defaultDropAnimationSideEffects, DndContext, DragOverlay, type DropAnimation } from '@dnd-kit/core'
import { motion } from 'motion/react'
import { useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { CardView } from './Card'
import { Column } from './Column'
import { Cursors, reportCardDrag, setCursorDrag, useCursorSender } from './Cursors'
import { ConfluencePage } from './Confluence'
import { FocusPane } from './Detail'
import { closeTicketPopup, openTicketPopup, useTicketPopup } from './popup'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { SprintBar } from './Header'
import { HoverPreview } from './HoverPreview'
import { openSettings } from '../settings/store'
import { type Board, categoryOf, colId, type DragState, type Live, TrackerScope, useBoards, useLive } from './store'
import { Confetti, type ConfettiRef } from '@/components/ui/confetti'
import { keyInHref } from '../../../../shared/keys.mts'
import type { Issue } from '../../../../shared/board'

const COL_GAP = 8

const dropAnimation: DropAnimation = {
  duration: 240,
  easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)',
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: '0' } } })
}

/** A tracker's board (`tracker` null: the first one): columns by status, cards to drag (a drop is a transition). */
export function BoardPane({ tracker }: { tracker: string | null }) {
  const all = useBoards()
  const b = tracker ? all.boards[tracker] : all.primary
  if (!b) {
    if (all.loading) return <Skeleton />
    if (all.error) return <ErrorState title="Board config not readable" message={all.error} />
    if (!all.trackers.length) return <NoBoard />
    return <ErrorState title="Board not configured" message={`There is no tracker "${tracker}" in trackers.json any more.`} />
  }
  return (
    <TrackerScope board={b}>
      <BoardOf b={b} />
    </TrackerScope>
  )
}

function BoardOf({ b }: { b: Board }) {
  // The others' pointers, and mine to them, only where the tracker relays them (QUEST).
  // A board tab its pane keeps hidden sends no pointer and draws none.
  const shown = useShown()
  const live = !!b.tracker.capabilities.cursors && !!b.snap && shown
  const area = useRef<HTMLElement>(null)
  useCursorSender(b.tracker.id, area, live)
  if (!b.snap)
    return b.error ? <ErrorState title={`${b.tracker.name} not reachable`} message={b.error} onRetry={b.refresh} /> : <Skeleton />
  return (
    <div data-board={b.tracker.id} className="relative flex h-full min-h-0 flex-col">
      <SprintBar
        sprint={b.snap.sprint}
        boardName={b.snap.boardName}
        issues={b.sprintIssues}
        fetchedAt={b.snap.fetchedAt}
        refreshing={b.refreshing}
        onRefresh={b.refresh}
        backlog={{ count: b.backlogCount, shown: b.showBacklog, toggle: b.toggleBacklog }}
        done={b.columns.some((c) => categoryOf(c) === 'done') ? { mode: b.doneMode, set: b.setDoneMode } : undefined}
      />
      <DndContext
        sensors={b.dnd.sensors}
        collisionDetection={b.dnd.collision}
        onDragStart={(e) => {
          b.dnd.onDragStart(e)
          if (live) reportCardDrag(area.current, String(e.active.id), e.activatorEvent)
        }}
        onDragOver={b.dnd.onDragOver}
        onDragEnd={(e) => {
          if (live) setCursorDrag(null)
          b.dnd.onDragEnd(e)
        }}
        onDragCancel={() => {
          if (live) setCursorDrag(null)
          b.dnd.onDragCancel()
        }}
      >
        <main ref={area} className="min-h-0 flex-1 overflow-x-auto p-2">
          <div className="flex h-full" style={{ gap: COL_GAP }}>
            {b.columns.map((c, i) => (
              <Column
                key={c.name}
                id={colId(i)}
                anchor={live ? c.statusIds[0] : undefined}
                index={i}
                name={c.name}
                category={c.category}
                keys={b.cols[colId(i)] ?? NO_KEYS}
                issues={b.issues}
                pending={b.pending}
                drag={b.dnd.state}
                fold={b.folds[colId(i)] ?? 'show'}
                onFold={b.toggleDone}
                firstPaint={b.firstPaint}
                selected={b.boardSelected}
                progress={b.progress}
                unread={b.unreadCards}
                agents={b.agentsOnCards}
                onOpen={b.openCard}
              />
            ))}
          </div>
        </main>
        {createPortal(<Lifted drag={b.dnd.state} issues={b.issues} progress={b.progress} />, document.body)}
      </DndContext>
      {live && <Cursors tracker={b.tracker.id} root={area} issues={b.issues} columns={b.columns} progress={b.progress} />}
    </div>
  )
}

const NO_KEYS: string[] = []

/** The card under the pointer while it is dragged. Reads the drag itself, so the board does not render for it. */
function Lifted({
  drag,
  issues,
  progress
}: {
  drag: Live<DragState>
  issues: Record<string, Issue>
  progress: Record<string, { done: number; total: number }>
}) {
  const key = useLive(drag, (d) => d.activeKey)
  const outside = useLive(drag, (d) => d.dropPane != null)
  const active = key ? issues[key] : null
  return (
    <DragOverlay className="app-overlay" dropAnimation={outside ? null : dropAnimation}>
      {active ? <CardView issue={active} lifted progress={progress[active.key]} /> : null}
    </DragOverlay>
  )
}

/** The ticket in focus: description, sub-tasks, comments, its Claude sessions. */
export function TicketPane({ fixed }: { fixed?: string }) {
  const all = useBoards()
  const b = fixed ? all.boardFor(fixed) : all.ticketBoard
  if (!b) return <div className="grid h-full place-items-center text-[12.5px] text-fg-3">{all.loading ? 'Loading tickets …' : 'No board set up'}</div>
  return (
    <TrackerScope board={b}>
      <TicketOf b={b} fixed={fixed} />
    </TrackerScope>
  )
}

function TicketOf({ b, fixed }: { b: Board; fixed?: string }) {
  useEffect(() => {
    if (fixed) b.ensure(fixed)
  }, [fixed, b])
  if (!b.snap) return <div className="grid h-full place-items-center text-[12.5px] text-fg-3">Loading tickets …</div>
  const f = fixed ? (b.issueFor(fixed) ?? null) : b.focus
  return (
    <div className="flex h-full min-h-0 flex-col [&>*]:rounded-none [&>*]:border-0 [&>*]:shadow-none">
      <FocusPane
        focus={f}
        pinned={!fixed && b.selected != null && f?.key === b.selected}
        site={b.snap.site}
        columns={b.columns}
        pending={b.pending}
        subtasks={f ? (b.subsByParent[f.key] ?? []) : []}
        parentOnBoard={b.focusIsSub && f?.parent ? (b.issues[f.parent.key] ?? null) : null}
        knows={b.knows}
        unread={b.unread}
        recent={b.recent}
        agents={f ? (b.agentsByKey[f.key] ?? []) : []}
        onCreateSubtask={b.createSubtask}
        onUnpin={b.unpin}
        onSelect={b.select}
        onMove={b.moveAny}
      />
    </div>
  )
}

/** The board whose Confluence a page belongs to (same site), if any. */
export function wikiBoard(all: { boards: Record<string, Board> }, url: string): Board | null {
  return (
    Object.values(all.boards).find((b) => {
      if (!b.tracker.capabilities.confluence || !b.snap) return false
      try {
        return new URL(url).origin === new URL(b.snap.site).origin
      } catch {
        return false
      }
    }) ?? null
  )
}

/** A Confluence page in a tab. */
export function PagePane({ url }: { url: string }) {
  const b = wikiBoard(useBoards(), url)
  if (!b?.snap) return null
  return <ConfluencePage url={url} site={b.snap.site} tracker={b.tracker.id} />
}

/** Once per window: hover cards for ticket keys, and confetti. */
export function BoardOverlays() {
  const all = useBoards()
  const confetti = useRef<ConfettiRef>(null)
  const lookup = (key: string) => all.boardFor(key)?.lookup(key)
  const progress = useMemo(() => Object.assign({}, ...Object.values(all.boards).map((b) => b.progress)), [all.boards])
  const celebrate = useRef((key: string) =>
      // Settings → Board can turn it off; it also stays still when motion is reduced.
      getPref('board.confetti') && !reducedMotion() &&
      requestAnimationFrame(() => {
        const r = document.querySelector(`[data-key="${key}"]`)?.getBoundingClientRect()
        void confetti.current?.fire({
          origin: { x: r ? (r.left + r.width / 2) / innerWidth : 0.5, y: r ? (r.top + r.height / 2) / innerHeight : 0.4 },
          particleCount: 90,
          spread: 78,
          startVelocity: 34,
          ticks: 190,
          scalar: 0.9,
          colors: ['#3fae78', '#c2603f', '#e9b02c', '#5e8cf0', '#8d93a5']
        })
      })
  )
  useEffect(() => {
    for (const b of Object.values(all.boards)) b.celebrateRef.current = celebrate.current
  }, [all.boards])
  return (
    <>
      <HoverPreview
        lookup={lookup}
        progress={progress}
        trackerFor={(key) => all.boardFor(key)?.tracker.id ?? null}
        iconsFor={(key) => all.boardFor(key)?.icons ?? {}}
        keyIn={(href) => keyInHref(href, all.trackers.map((t) => t.issueUrl).filter(Boolean))}
      />
      <TicketPopup />
      <Confetti
        ref={confetti}
        manualstart
        globalOptions={{ resize: true, useWorker: false }}
        className="pointer-events-none fixed inset-0 z-[60] size-full"
      />
    </>
  )
}

/** A ticket over the board (Settings → Board → Open tickets: popup), like on QUEST's own site. */
function TicketPopup() {
  const t = useTicketPopup()
  const all = useBoards()
  const b = t ? all.boards[t.tracker] : undefined
  const close = (): void => {
    closeTicketPopup()
    b?.unpin()
  }
  // Keep the last ticket while the popup fades out.
  const last = useRef(t)
  if (t) last.current = t
  const key = t?.key ?? last.current?.key
  const board = b ?? (last.current ? all.boards[last.current.tracker] : undefined)
  const f = key && board ? (board.issueFor(key) ?? null) : null
  useEffect(() => {
    if (t && b) b.ensure(t.key)
  }, [t, b])
  return (
    <Dialog open={!!t && !!b} onOpenChange={(o) => !o && close()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        data-ticket-popup
        className="flex h-[min(820px,calc(100vh-5rem))] w-[760px] max-w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden rounded-2xl border-line-strong bg-surface p-0 shadow-[var(--shadow-lift)] sm:max-w-[760px] [&>section]:rounded-none [&>section]:border-0 [&>section]:shadow-none"
      >
        <DialogTitle className="sr-only">{f ? `${f.key} ${f.summary}` : 'Ticket'}</DialogTitle>
        {board?.snap && (
          <FocusPane
            focus={f}
            pinned
            site={board.snap.site}
            columns={board.columns}
            pending={board.pending}
            subtasks={f ? (board.subsByParent[f.key] ?? []) : []}
            parentOnBoard={f?.subtask && f.parent ? (board.issues[f.parent.key] ?? null) : null}
            knows={board.knows}
            unread={board.unread}
            recent={board.recent}
            agents={f ? (board.agentsByKey[f.key] ?? []) : []}
            onCreateSubtask={board.createSubtask}
            onUnpin={close}
            onSelect={(k) => (board.knows(k) ? openTicketPopup(board.tracker.id, k) : board.select(k))}
            onMove={board.moveAny}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Skeleton() {
  return (
    <main className="flex h-full gap-2 p-2">
      {[3, 1, 2, 2, 1].map((n, i) => (
        <section key={i} className="flex min-w-[180px] flex-1 basis-0 flex-col">
          <div className="flex h-9 items-center px-2.5">
            <div className="skeleton h-3 w-20 rounded" />
          </div>
          <div className="flex-1 space-y-1.5 rounded-xl bg-surface-2 p-1.5">
            {Array.from({ length: n }, (_, j) => (
              <div key={j} className="skeleton h-[92px] rounded-[10px]" />
            ))}
          </div>
        </section>
      ))}
    </main>
  )
}

function ErrorState({ title, message, onRetry }: { title: string; message: string; onRetry?: () => void }) {
  return (
    <div className="grid h-full place-items-center p-8">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="max-w-md text-center">
        <div className="text-[14px] font-semibold text-fg">{title}</div>
        <p className="mt-2 text-[12.5px] leading-relaxed break-words text-fg-2 select-text">{message}</p>
        <p className="mt-3 text-[12px] text-fg-3">Config: ~/.config/larp/trackers.json</p>
        {onRetry && (
          <button
            onClick={onRetry}
            className="mt-5 h-8 rounded-lg bg-fg px-4 text-[12.5px] font-medium text-[var(--bg)] transition-opacity hover:opacity-90"
          >
            Try again
          </button>
        )}
      </motion.div>
    </div>
  )
}

/** No tracker configured yet. */
function NoBoard() {
  return (
    <div className="grid h-full place-items-center p-8">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="max-w-md text-center">
        <div className="text-[14px] font-semibold text-fg">No board yet</div>
        <p className="mt-2 text-[12.5px] leading-relaxed text-fg-2">
          Atlas ADE shows the tickets of the trackers listed in <span className="font-mono text-[12px] select-text">~/.config/larp/trackers.json</span>.
          None are set up.
        </p>
        <button
          onClick={() => openSettings('boards')}
          className="mt-5 h-8 rounded-lg bg-fg px-4 text-[12.5px] font-medium text-[var(--bg)] transition-opacity hover:opacity-90"
        >
          Add a board
        </button>
      </motion.div>
    </div>
  )
}
