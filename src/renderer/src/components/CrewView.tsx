import { Archive, ArrowUpRight, Check, CircleAlert, Hand, KeyRound, Layers, MessageSquare, Play, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { useEffect, useId, useMemo, useState } from 'react'
import type { HelperFacts, Session } from '../../../../shared/protocol'
import { claimsMerge, clampMax, crewState, holdsSlot, openerText } from '../../../../shared/orchestrator.mts'
import { agentOf } from '../../../../shared/agent-kind.mts'
import { errorLine, failedExit } from '../../../../shared/exit.mts'
import { ago, groupOf } from '@/lib/session'
import { AgentMark } from './AgentBits'
import { PrIcon } from './PrIcon'
import { StatusIcon } from './StatusIcon'
import { Hint } from '@/components/ui/tooltip'
import type { PaneActions } from './Panes'
import { usePref } from '@/lib/prefs'
import { layoutTransition } from '@/lib/zen.mts'
import { FADE, MOVE, quiet } from '@/lib/viewmotion.mts'

/** The design's groups. A helper asking its lead without a gate is the lead's business, so it counts as working. */
type Section = 'needs' | 'queued' | 'working' | 'reported' | 'verified' | 'archived'
const SECTIONS: { id: Section; label: string; hint?: string }[] = [
  { id: 'needs', label: 'Needs you', hint: 'Permission prompts, gates and helpers that exited wait for you, not for the orchestrator.' },
  { id: 'queued', label: 'Queued' },
  { id: 'working', label: 'Working' },
  { id: 'reported', label: 'Reported', hint: 'Turn ended. The orchestrator has not checked the report yet.' },
  { id: 'verified', label: 'Verified' },
  { id: 'archived', label: 'Archived' }
]

function sectionOf(h: Session): Section {
  const st = crewState(h)
  if (st === 'attention' || st === 'failed' || (st === 'asking' && h.asking?.gate)) return 'needs'
  if (st === 'asking') return 'working'
  if (st === 'stopped') return 'reported'
  return st
}

const firstLine = (t: string | null | undefined): string | null => t?.trim().split('\n').find((l) => l.trim())?.trim() ?? null
const kTokens = (n: number): string => `${Math.round(n / 1000)}k`

/**
 * An orchestrator's helpers, next to its chat. What LARP observes (branch, PR, CI) stands beside what the
 * orchestrator asserts (mark_verified), and gate cards let the user release or hold a step directly.
 */
export function CrewView({ lead, a }: { lead: Session; a: PaneActions }) {
  const helpers = useMemo(
    () =>
      Object.values(a.sessions)
        .filter((h) => h.parent === lead.id)
        .sort((x, y) => x.createdAt.localeCompare(y.createdAt)),
    [a.sessions, lead.id]
  )
  const by = useMemo(() => {
    const m = new Map<Section, Session[]>()
    for (const h of helpers) m.set(sectionOf(h), [...(m.get(sectionOf(h)) ?? []), h])
    return m
  }, [helpers])
  const max = clampMax(lead.maxHelpers)
  const used = helpers.filter(holdsSlot).length
  const limit = lead.compactAt ?? lead.live?.window ?? null
  const context = lead.live?.context ?? null
  // Right after a batch is checked: nothing runs, the cache is warm, and no note can land during the compaction.
  const compactNow =
    lead.running &&
    lead.status === 'waiting' &&
    !by.get('working')?.length &&
    !by.get('needs')?.length &&
    !!by.get('verified')?.length &&
    !!context &&
    !!limit &&
    context > limit / 2

  // A helper that changes state moves to its new section instead of vanishing from one and popping up in the
  // other. Its own rows, so a crew shown twice (two panes) does not fly between them. Zen: rows jump, as these
  // moves are the helpers' doing, not the user's.
  const group = useId()
  const zen = usePref('zen')
  const move = layoutTransition(zen, MOVE)
  // The heading of a section that appears (its first helper) fades in, so it does not pop up over the rows sliding
  // away. Only the heading: the helper row flies in from its old section and stays visible.
  const still = quiet(zen)
  // Measured when a helper changes section or place, not on every update of a helper's line.
  const order = SECTIONS.map(({ id }) => `${id}:${(by.get(id) ?? []).map((h) => h.id).join(',')}`).join('|')
  return (
    <LayoutGroup id={group}>
    <motion.div layoutScroll className="absolute inset-0 overflow-y-auto px-4 pt-3 pb-6">
      <div className="mb-3 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold">Crew</div>
          <div className="text-[12px] text-fg-3 tabular-nums">
            {used} of {max} helpers at work
            {context && limit ? ` · context ${kTokens(context)} of ${kTokens(limit)}` : ''}
          </div>
        </div>
        {compactNow && (
          <Hint label="Nothing runs and the batch is checked: compacting now is cheap, and no note arrives during it.">
            <button
              onClick={() => void window.larp.say(lead.id, '/compact')}
              className="flex h-7 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[12px] text-fg-2 transition-colors hover:bg-surface-2"
            >
              <Layers size={12} /> Compact now
            </button>
          </Hint>
        )}
      </div>
      {!helpers.length && (
        <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[12.5px] text-fg-3">
          No helpers yet. The orchestrator starts them with start_helper.
        </p>
      )}
      <AnimatePresence initial={false}>
      {SECTIONS.map(({ id, label, hint }) => {
        const list = by.get(id) ?? []
        if (!list.length) return null
        return (
          <motion.section
            key={id}
            layout="position"
            layoutDependency={order}
            transition={move}
            className="mb-4"
            data-crew-section={id}
          >
            <motion.h3
              initial={still ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={FADE}
              className="mb-1.5 flex items-baseline gap-2 text-[11.5px] font-medium text-fg-2"
            >
              {label} <span className="text-fg-3 tabular-nums">{list.length}</span>
              {hint && <span className="truncate font-normal text-fg-3">{hint}</span>}
            </motion.h3>
            <div className="space-y-1.5">
              {list.map((h) => (
                <HelperRow key={h.id} h={h} section={id} a={a} order={order} move={move} />
              ))}
            </div>
          </motion.section>
        )
      })}
      </AnimatePresence>
    </motion.div>
    </LayoutGroup>
  )
}

/** LARP's own look at a helper's worktree and GitHub: fetched when its state changes, since it runs git and gh. */
function useFacts(h: Session, on: boolean): HelperFacts | null {
  const [facts, setFacts] = useState<HelperFacts | null>(null)
  useEffect(() => {
    if (!on) return
    let alive = true
    window.larp
      .facts(h.id)
      .then((f) => alive && setFacts(f))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [h.id, on, h.status, h.running, h.verified?.at, h.pr?.state])
  return facts
}

function HelperRow({ h, section, a, order, move }: { h: Session; section: Section; a: PaneActions; order: string; move: ReturnType<typeof layoutTransition> }) {
  const facts = useFacts(h, section !== 'queued' && section !== 'archived')
  const [writing, setWriting] = useState(false)
  const [text, setText] = useState('')
  const [archiving, setArchiving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const pr = facts?.pr ?? h.pr ?? null
  const branch = facts?.branch ?? h.worktree?.branch ?? h.branch ?? null
  const report = firstLine(h.last?.text)
  const mismatch = claimsMerge({ last: h.last, pr })
  const ctx = h.live?.context && h.live.window ? Math.round((100 * h.live.context) / h.live.window) : null
  const open = (h.gates ?? []).filter((g) => g.open)
  const run = (p: Promise<unknown>): void => {
    setErr(null)
    p.catch((e: Error) => setErr(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')))
  }

  return (
    <motion.div
      layoutId={h.id}
      layout="position"
      layoutDependency={order}
      transition={move}
      data-crew-row={h.id}
      className={[
        'rounded-lg border bg-surface px-3 py-2 transition-colors',
        mismatch ? 'border-[var(--bad)]/60' : 'border-line',
        section === 'archived' ? 'opacity-60' : ''
      ].join(' ')}
    >
      <div className="flex min-w-0 items-center gap-2">
        <StatusIcon group={groupOf(h)} size={11} />
        <button onClick={() => a.show(h.id)} className="min-w-0 truncate text-left text-[12.5px] font-medium hover:underline">
          {h.key ?? h.name}
        </button>
        <span className="shrink-0 text-[11px] text-fg-3">{stateLabel(h)}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[11px] text-fg-3 tabular-nums">
          {branch && <span className="max-w-[180px] truncate font-mono text-[10.5px]">{branch}</span>}
          {pr && <PrIcon pr={pr} />}
          {facts?.checks && <Checks c={facts.checks} />}
          {ctx != null && (
            <Hint label="Context in use">
              <span>{ctx}%</span>
            </Hint>
          )}
          <AgentMark agent={agentOf(h)} />
        </span>
      </div>
      {report && section !== 'queued' && (
        <p className="mt-1 line-clamp-2 text-[12px] text-fg-2">{report}</p>
      )}
      {section === 'queued' && h.queued && (
        <p className="mt-1 text-[12px] text-fg-3">
          {h.queued.after.length ? `Waits for ${h.queued.after.map((id) => a.sessions[id]?.key ?? a.sessions[id]?.name ?? id.slice(0, 8)).join(', ')}` : 'Waits for a free slot'}
        </p>
      )}
      {section === 'queued' && h.startError && (
        <p className="mt-1 flex items-center gap-1.5 text-[12px] text-[var(--bad-text)]">
          <CircleAlert size={12} className="shrink-0" />
          Could not start: {firstLine(h.startError.message)}
        </p>
      )}
      {section === 'needs' && failedExit(h.exit) && !h.running && (
        <p className="mt-1 flex items-center gap-1.5 text-[12px] text-fg-2">
          <CircleAlert size={12} className="shrink-0 text-[var(--bad)]" />
          <span className="min-w-0 truncate font-mono text-[11.5px]">{errorLine(h.exit.lines) ?? 'Its terminal showed nothing.'}</span>
        </p>
      )}
      {h.asking && !h.asking.gate && !h.asking.answer && (
        <p className="mt-1 text-[12px] text-fg-3">
          Asks the orchestrator: <span className="text-fg-2">{firstLine(h.asking.question)}</span>
        </p>
      )}
      {section === 'needs' && h.status === 'attention' && (
        <p className="mt-1 flex items-center gap-1.5 text-[12px] text-fg-2">
          <CircleAlert size={12} className="text-[var(--warn)]" />
          {h.ask?.title ?? 'Waits for a permission prompt'}. Open its pane to answer it.
        </p>
      )}
      {h.asking?.gate && !h.asking.answer && <GateCard h={h} gate={h.asking.gate} question={h.asking.question} run={run} />}
      {(section === 'verified' || mismatch) && (
        <div className="mt-2 grid grid-cols-2 gap-3 border-t border-line pt-2 text-[11.5px]">
          <div>
            <div className="mb-0.5 text-fg-3">Observed by LARP</div>
            <div className={mismatch ? 'text-[var(--bad-text)]' : 'text-fg-2'}>
              {pr ? `PR #${pr.number} ${pr.state}` : 'No pull request'}
              {facts?.checks ? ` · CI ${checksText(facts.checks)}` : ''}
              {mismatch ? ' · the report says merged' : ''}
            </div>
          </div>
          <div>
            <div className="mb-0.5 text-fg-3">Asserted by the orchestrator</div>
            <div className="text-fg-2">{h.verified?.evidence ?? 'Not verified'}</div>
          </div>
        </div>
      )}
      {(open.length > 0 || (h.gateLog?.length ?? 0) > 0) && <GateLog h={h} />}
      {h.archiveReason && <p className="mt-1 text-[11.5px] text-fg-3">Archived unverified: {h.archiveReason}</p>}
      <div className="mt-1.5 flex items-center gap-1">
        <Act onClick={() => a.show(h.id)} icon={<ArrowUpRight size={11} />}>
          Open
        </Act>
        {section === 'queued' && (
          <Act onClick={() => run(window.larp.startNow(h.id))} icon={<Play size={11} />}>
            Start now
          </Act>
        )}
        {h.running && (
          <Act onClick={() => setWriting((w) => !w)} icon={<MessageSquare size={11} />}>
            Message
          </Act>
        )}
        {section !== 'archived' && (
          <Act
            onClick={() => (h.verified ? run(window.larp.archiveHelper(h.id)) : setArchiving((x) => !x))}
            icon={<Archive size={11} />}
          >
            Archive
          </Act>
        )}
        {err && <span className="ml-1 truncate text-[11.5px] text-[var(--bad-text)]">{err}</span>}
      </div>
      {writing && (
        <Inline
          placeholder={`Message ${h.key ?? h.name}`}
          value={text}
          onChange={setText}
          onSubmit={() => {
            if (!text.trim()) return
            run(window.larp.messageHelper(h.id, text).then(() => setText('')))
            setWriting(false)
          }}
          action="Send"
        />
      )}
      {archiving && (
        <Inline
          placeholder="Not verified yet. Why archive it?"
          value={text}
          onChange={setText}
          onSubmit={() => {
            if (!text.trim()) return
            run(window.larp.archiveHelper(h.id, true, text).then(() => setText('')))
            setArchiving(false)
          }}
          action="Archive anyway"
        />
      )}
    </motion.div>
  )
}

function stateLabel(h: Session): string {
  const st = crewState(h)
  if (st === 'asking') return h.asking?.gate ? `gate ${h.asking.gate}` : 'asks the orchestrator'
  if (st === 'attention') return 'needs you'
  if (st === 'stopped') return 'stopped, no report'
  if (st === 'failed') return h.exit?.code == null ? 'ended by a signal' : `exited with code ${h.exit.code}`
  if (st === 'reported' && h.last?.at) return `reported ${ago(h.last.at)}`
  return st
}

const checksText = (c: NonNullable<HelperFacts['checks']>): string =>
  c.failed ? `${c.failed} failing (${c.failing.join(', ')})` : c.pending ? `${c.pending} pending` : `${c.passed} passed`

function Checks({ c }: { c: NonNullable<HelperFacts['checks']> }) {
  const colour = c.failed ? 'var(--bad)' : c.pending ? 'var(--warn)' : 'var(--ok)'
  const Icon = c.failed ? X : c.pending ? CircleAlert : Check
  return (
    <Hint label={`CI: ${checksText(c)}`}>
      <span aria-label={`CI: ${checksText(c)}`} className="flex items-center" style={{ color: colour }}>
        <Icon size={11} strokeWidth={2.4} />
      </span>
    </Hint>
  )
}

/**
 * Who opened which gate and whether the step ran, newest first: the user reads in the morning what a standing
 * approval let through at night. Openings from before the log (an open gate without an entry) show as well.
 */
function GateLog({ h }: { h: Session }) {
  const log = [...(h.gateLog ?? [])].reverse().slice(0, 4)
  const unlogged = (h.gates ?? []).filter((g) => g.open && !log.some((e) => e.gate === g.name && e.at === g.open!.at))
  return (
    <ul data-gate-log className="mt-1.5 space-y-0.5 border-t border-line pt-1.5 text-[11.5px] text-fg-3">
      {unlogged.map((g) => (
        <li key={g.name} className="flex min-w-0 items-center gap-1.5">
          <KeyRound size={11} className="shrink-0 text-[var(--warn)]" />
          <span className="font-medium text-fg-2">{g.name}</span> open for one run, by {openerText(g.open!)}
        </li>
      ))}
      {log.map((e) => (
        <li key={`${e.gate}-${e.at}`} className="flex min-w-0 items-center gap-1.5">
          {e.by === 'rule' ? (
            <ShieldCheck size={11} className="shrink-0 text-[var(--ok)]" />
          ) : (
            <KeyRound size={11} className="shrink-0 text-[var(--warn)]" />
          )}
          <span className="shrink-0 font-medium text-fg-2">{e.gate}</span>
          <span className="min-w-0 truncate">
            {e.by === 'rule' ? `opened by ${openerText(e)}` : `opened by ${openerText(e)}: “${e.words}”`}
            {e.by === 'rule' && e.words.includes('; ') ? ` · ${e.words.slice(e.words.indexOf('; ') + 2)}` : ''}
            {' · '}
            {ago(e.at)}
            {e.ran ? (
              <>
                {' · ran '}
                <span className="font-mono text-[10.5px]">{e.ran.command}</span>
              </>
            ) : (h.gates ?? []).some((g) => g.name === e.gate && g.open?.at === e.at) ? (
              ' · open for one run'
            ) : (
              ' · not used'
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** "<helper> asks to run a gated step", with Go and Hold. Go opens the gate once; the orchestrator gets the user's words. */
function GateCard({ h, gate, question, run }: { h: Session; gate: string; question: string; run: (p: Promise<unknown>) => void }) {
  const [words, setWords] = useState('')
  const g = h.gates?.find((x) => x.name === gate)
  return (
    <div data-gate-card className="mt-2 rounded-lg border border-[var(--warn)]/50 bg-[var(--warn)]/[0.06] px-3 py-2">
      <div className="flex items-center gap-1.5 text-[12px] font-medium">
        <ShieldAlert size={12} className="text-[var(--warn-text)]" />
        {h.key ?? h.name} asks to run the gated step “{gate}”
      </div>
      <p className="mt-1 text-[12px] text-fg-2">{question}</p>
      {g && (g.about ? <p className="mt-0.5 text-[11.5px] text-fg-3">Gated: {g.about}</p> : <p className="mt-0.5 font-mono text-[10.5px] text-fg-3">{g.pattern}</p>)}
      <div className="mt-2 flex items-center gap-1.5">
        <input
          value={words}
          onChange={(e) => setWords(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && run(window.larp.openGate(h.id, gate, words.trim() || 'Go'))}
          placeholder="Your words for the orchestrator (optional)"
          className="h-7 min-w-0 flex-1 rounded-md border border-line bg-surface-2/60 px-2 text-[12px] outline-none placeholder:text-fg-3 focus:border-[var(--ring)]"
        />
        <button
          onClick={() => run(window.larp.openGate(h.id, gate, words.trim() || 'Go'))}
          className="flex h-7 items-center gap-1 rounded-md bg-fg px-2.5 text-[12px] font-medium text-[var(--bg)] hover:opacity-90"
        >
          <Play size={11} /> Go
        </button>
        <button
          onClick={() => run(window.larp.holdGate(h.id, gate, words.trim() || 'Hold'))}
          className="flex h-7 items-center gap-1 rounded-md border border-line px-2.5 text-[12px] text-fg-2 hover:bg-surface-2"
        >
          <Hand size={11} /> Hold
        </button>
      </div>
    </div>
  )
}

function Act({ onClick, icon, children }: { onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg-2"
    >
      {icon}
      {children}
    </button>
  )
}

function Inline({
  placeholder,
  value,
  onChange,
  onSubmit,
  action
}: {
  placeholder: string
  value: string
  onChange: (v: string) => void
  onSubmit: () => void
  action: string
}) {
  return (
    <div className="mt-1.5 flex items-center gap-1.5">
      <input
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onSubmit()}
        placeholder={placeholder}
        className="h-7 min-w-0 flex-1 rounded-md border border-line bg-surface-2/60 px-2 text-[12px] outline-none placeholder:text-fg-3 focus:border-[var(--ring)]"
      />
      <button onClick={onSubmit} className="h-7 rounded-md border border-line px-2.5 text-[12px] text-fg-2 hover:bg-surface-2">
        {action}
      </button>
    </div>
  )
}
