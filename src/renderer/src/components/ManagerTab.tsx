// The manager's own side tab (shared/manager.mts): what its rules did, newest first, with Undo where an action can be
// taken back, and one line of estimated spend per project today. The away brief's card sits on its pinned row, and a
// toast names the manager for each action. Nothing here polls: the tab reads again when an action comes in.
import { Archive, Ban, CircleHelp, CirclePause, CirclePlay, Gauge, Layers, MessageCircleQuestion, MessageSquare, Play, Undo2, Wallet, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { Session } from '../../../../shared/protocol'
import type { ManagerCosts } from '../../../../shared/app'
import type { AutoRule, ManagerAction, RuleId } from '../../../../shared/manager.mts'
import { tokensText, usd } from '../../../../shared/costs.mts'
import { ago } from '@/lib/session'
import { usePref } from '@/lib/prefs'
import { layoutTransition } from '@/lib/zen.mts'
import { Reveal, still } from './Reveal'

const clean = (e: Error): string => e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '')
const RULE_ICON: Record<RuleId | AutoRule, typeof Archive> = {
  archiveMerged: Archive,
  nudgeStuck: MessageSquare,
  ticketStart: Play,
  autoStart: Play,
  autoNudge: MessageSquare,
  autoAnswer: MessageCircleQuestion,
  autoCleanup: Archive,
  autoHold: CirclePause,
  autoResume: CirclePlay,
  autoRefused: Ban,
  autoFallback: Wallet,
  autoModel: Gauge,
  autoGroup: Layers,
  clarify: CircleHelp
}

/** Listeners of the action log: a new action or an undo reads it again. */
const logSubs = new Set<() => void>()
const relog = (): void => logSubs.forEach((f) => f())

function undo(a: ManagerAction): void {
  void window.larp.managerUndo(a.id).then(
    () => {
      toast('Taken back', { description: a.what, duration: 4000 })
      relog()
    },
    (e: Error) => toast.error('Could not take it back', { description: clean(e) })
  )
}

/** Mounted once in App: a toast that names the manager for every action of its rules, with Undo where there is one. */
export function ManagerActionToasts() {
  useEffect(
    () =>
      window.larp.onManagerAction((e) => {
        relog()
        toast(`${e.byName} ${e.action.what}`, {
          description: e.action.why,
          duration: 8000,
          action: e.action.undo ? { label: 'Undo', onClick: () => undo(e.action) } : undefined
        })
      }),
    []
  )
  return null
}

/** The user is back and the manager wrote what happened: a card at the top of its pinned row until dismissed. */
export function AwayCard({ manager }: { manager: Session }) {
  const b = manager.awayBrief
  return (
    <Reveal show={!!b}>
      {b && (
        <div data-away-brief="" className="my-1 mr-1 ml-[25px] rounded-lg border border-line bg-surface-2/60 px-2.5 py-2">
          <div className="flex items-center gap-1.5 text-[10.5px] text-fg-3">
            <span className="min-w-0 flex-1 truncate">While you were away · {manager.name}</span>
            <button
              data-away-dismiss=""
              aria-label="Dismiss"
              onClick={() => void window.larp.managerAwayDismiss().catch(() => {})}
              className="rounded p-0.5 text-fg-3 transition-colors hover:text-fg"
            >
              <X size={12} />
            </button>
          </div>
          <p className="mt-0.5 text-[11.5px] leading-relaxed whitespace-pre-wrap text-fg-2">{b.text}</p>
        </div>
      )}
    </Reveal>
  )
}

/** Today's estimated spend: the total and the projects that cost most. */
function CostLine({ c }: { c: ManagerCosts | null }) {
  if (!c) return null
  const today = c.days[0]
  const total = c.total[today]
  const parts = c.projects
    .filter((p) => p.days[today])
    .slice(0, 4)
    .map((p) => {
      const t = p.days[today]
      const over = p.budget != null && t.usd > p.budget
      return (
        <span key={p.id ?? 'other'} data-cost-project={p.id ?? 'other'} className={over ? 'text-[var(--warn-text)]' : undefined}>
          {p.name} {usd(t.usd)}
          {p.budget != null && <span className="text-fg-3"> / {usd(p.budget)}</span>}
        </span>
      )
    })
  return (
    <div data-costs="" className="border-b border-line px-3 py-2 text-[11.5px] text-fg-2">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <span className="font-medium text-fg">Today ≈ {usd(total?.usd ?? 0)}</span>
        {total ? <span className="text-fg-3 tabular-nums">{tokensText(total.tokens)} tokens</span> : <span className="text-fg-3">nothing yet</span>}
        {parts}
      </div>
      <div className="mt-0.5 text-[10.5px] text-fg-3">Estimate from the transcripts at API list prices.</div>
    </div>
  )
}

export function ManagerTab({ s }: { s: Session }) {
  const zen = usePref('zen')
  const [log, setLog] = useState<ManagerAction[] | null>(null)
  const [costs, setCosts] = useState<ManagerCosts | null>(null)
  const read = useCallback(() => {
    void window.larp.managerActions().then(setLog, () => setLog([]))
    void window.larp.managerCosts(1).then(setCosts, () => setCosts(null))
  }, [])
  useEffect(() => {
    read()
    logSubs.add(read)
    return () => void logSubs.delete(read)
  }, [read, s.id])
  const calm = still()
  return (
    <div data-manager-tab="" className="flex h-full flex-col overflow-y-auto">
      <CostLine c={costs} />
      <div className="px-3 pt-2.5 pb-1 text-[11px] font-medium text-fg-3">What it did on its own</div>
      {log && !log.length && <p className="px-3 text-[11.5px] text-fg-3">Nothing yet. Rules and the Auto level are in Settings → Manager.</p>}
      <div className="px-1.5 pb-3">
        <AnimatePresence initial={false}>
          {(log ?? []).map((a) => {
            const Icon = RULE_ICON[a.rule] ?? Play
            return (
              <motion.div
                key={a.id}
                layout="position"
                transition={layoutTransition(zen)}
                initial={calm ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={calm ? undefined : { opacity: 0 }}
                data-action={a.id}
                data-action-rule={a.rule}
                data-action-refused={a.refused ? '' : undefined}
                className="flex items-start gap-2 rounded-lg px-1.5 py-1.5"
              >
                <Icon size={12} className="mt-[3px] shrink-0 text-fg-3" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className={['min-w-0 flex-1 truncate text-[12px] font-medium', a.undone ? 'text-fg-3 line-through' : a.refused ? 'text-fg-3' : 'text-fg'].join(' ')}>{a.what}</span>
                    <span className="shrink-0 text-[10.5px] text-fg-3 tabular-nums">{ago(a.at)}</span>
                  </div>
                  <div className="text-[11.5px] text-fg-2">{a.why}</div>
                  {a.question && (
                    <div data-action-qa="" className="mt-1 border-l-2 border-line pl-2 text-[11.5px] text-fg-2">
                      <div className="text-fg-3">{a.question}</div>
                      <div>→ {a.answer}</div>
                    </div>
                  )}
                  {a.undoNote && <div className="mt-0.5 text-[10.5px] text-fg-3">{a.undoNote}</div>}
                  {a.undo && !a.undone && (
                    <button
                      data-action-undo={a.id}
                      onClick={() => undo(a)}
                      className="mt-1 flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
                    >
                      <Undo2 size={11} />
                      Undo
                    </button>
                  )}
                  {a.undone && <div className="mt-0.5 text-[10.5px] text-fg-3">Taken back {ago(a.undone)}</div>}
                </div>
              </motion.div>
            )
          })}
        </AnimatePresence>
      </div>
    </div>
  )
}
