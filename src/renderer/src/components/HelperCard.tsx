// A helper in its lead's chat: the card of the lead's start_helper call, with the look of a subagent's card (task,
// agent, state, one line of what it does now). A click opens the helper's own session. A gate it asks to run shows
// on the card with Go and Hold; the gate log, the lead's verified mark and what Atlas ADE observes sit in its details,
// so the user can read them after the fact.
import { Archive, Check, ChevronRight, CircleAlert, CircleHelp, Hand, KeyRound, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { HelperFacts, Session } from '../../../../shared/protocol'
import type { CallData } from '../../../../shared/chat.mts'
import { claimsMerge, openerText } from '../../../../shared/helpers.mts'
import { heldHelper, helperCard, START_HELPER, startedHelper } from '../../../../shared/helper-card.mts'
import { mcpCallArgs } from '../../../../shared/panel.mts'
import type { Question } from '../../../../shared/clarify.mts'
import { agentOf, AGENT_NAMES } from '../../../../shared/agent-kind.mts'
import { ago } from '@/lib/session'
import { showTab } from '@/lib/agents'
import { useSession } from '@/lib/helpers'
import { Hint } from '@/components/ui/tooltip'
import { AgentClock, AgentMark, SwapLine } from './AgentCard'
import { PrIcon } from './PrIcon'
import { Reveal } from './Reveal'

const errText = (e: Error): string => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** The card of a start_helper call; `fallback` (the plain call row) while it runs, when it was refused, or when the helper is gone. */
export function HelperCallCard({ call, fallback }: { call: CallData; fallback: React.ReactNode }) {
  const id = startedHelper(call.result)
  const h = useSession(id)
  const held = id ? null : heldHelper(call.result)
  const name = held ? mcpCallArgs(call, START_HELPER)?.name : null
  if (held) return <HeldHelperCard name={typeof name === 'string' && name.trim() ? name.trim() : null} questions={held} />
  if (!h) return <>{fallback}</>
  return <HelperCard h={h} />
}

/** A helper Atlas ADE did not start because its brief left questions open: the lead answers them or asks the user. */
function HeldHelperCard({ name, questions }: { name: string | null; questions: Question[] }) {
  return (
    <div data-helper-held="" data-zen-card className="rounded-xl border border-line bg-surface px-3 py-2.5">
      <div className="flex items-start gap-2.5">
        <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2">
          <CircleHelp size={14} className="text-fg-3" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex h-6 items-center gap-2">
            <span className="min-w-0 truncate text-[12.5px] font-medium text-fg">{name ?? 'Helper'}</span>
            <span className="shrink-0 text-[11.5px] text-fg-3">not started</span>
          </span>
          <span data-zen-hide className="block text-[11px] leading-4 text-fg-3">
            The brief leaves {questions.length === 1 ? 'one question' : `${questions.length} questions`} open. The lead answers them or asks you.
          </span>
          <ol className="mt-1.5 space-y-1">
            {questions.map((q, i) => (
              <li key={i} className="text-[12px] leading-[1.45] text-fg-2">
                {q.q}
                {q.options.length > 0 && <span className="text-fg-3"> · {q.options.join(' · ')}</span>}
              </li>
            ))}
          </ol>
        </span>
      </div>
    </div>
  )
}

export function HelperCard({ h }: { h: Session }) {
  const c = helperCard(h)
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = (p: Promise<unknown>): void => {
    setErr(null)
    p.catch((e: Error) => setErr(errText(e)))
  }
  const agent = agentOf(h)
  const branch = h.worktree?.branch ?? h.branch ?? null
  const meta = ['Helper', AGENT_NAMES[agent], h.live?.modelName || null, branch].filter(Boolean).join(' · ')
  const show = (): void => showTab(h.id)
  const logged = (h.gateLog?.length ?? 0) > 0 || (h.gates ?? []).some((g) => g.open)
  const running = c.mark === 'running'
  return (
    <div
      data-helper-card={c.state}
      data-zen-card
      role="button"
      tabIndex={0}
      onClick={show}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          show()
        }
      }}
      className={[
        'group cursor-pointer rounded-xl border bg-surface px-3 py-2.5 text-left transition-colors outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-inset',
        c.needsYou ? 'border-[var(--warn)]/60' : claimsMerge(h) ? 'border-[var(--bad)]/60' : running ? 'border-line-strong' : 'border-line'
      ].join(' ')}
    >
      <div className="flex items-start gap-2.5">
        <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2">
          {c.needsYou ? <CircleAlert size={14} className="text-[var(--warn)]" /> : <AgentMark status={c.mark} quiet={c.state === 'asking'} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex h-6 items-center gap-2">
            <span className="min-w-0 truncate text-[12.5px] font-medium text-fg">{h.key ? `${h.key} · ${h.name}` : h.name}</span>
            <span className={['shrink-0 text-[11.5px]', c.needsYou ? 'text-[var(--warn-text)]' : 'text-fg-3'].join(' ')}>{c.label}</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {h.pr && <PrIcon pr={h.pr} />}
              <AgentClock from={h.createdAt} to={h.last?.at ?? h.statusAt} running={running} />
            </span>
          </span>
          <span data-zen-hide className="block h-4 truncate text-[11px] leading-4 text-fg-3">
            {meta}
          </span>
          <span className="mt-1 block">
            <SwapLine
              text={c.line}
              live={running && c.state === 'working' && c.line !== 'Working'}
              className={c.mark === 'failed' ? 'text-[var(--bad-text)]' : running || c.needsYou ? 'text-fg-2' : 'text-fg-3'}
            />
          </span>
        </span>
      </div>
      {c.gate && <GateAsk h={h} gate={c.gate} run={run} />}
      <div className="mt-1.5 flex items-center gap-1 border-t border-line pt-1" onClick={(e) => e.stopPropagation()}>
        <button
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex items-center gap-1 rounded-md px-1 py-0.5 text-[11.5px] text-fg-3 transition-colors hover:text-fg-2"
        >
          <ChevronRight size={12} className={['shrink-0 transition-transform duration-200', open ? 'rotate-90' : ''].join(' ')} />
          Details{logged ? ' · gates' : ''}
        </button>
        {err && <span className="ml-auto min-w-0 truncate text-[11.5px] text-[var(--bad-text)]">{err}</span>}
      </div>
      <Reveal show={open}>
        <div onClick={(e) => e.stopPropagation()} className="cursor-default">
          {open && <Details h={h} run={run} />}
        </div>
      </Reveal>
    </div>
  )
}

/** Atlas ADE's own look at a helper's worktree and GitHub, fetched when the details open: it runs git and gh. */
function useFacts(h: Session): HelperFacts | null {
  const [facts, setFacts] = useState<HelperFacts | null>(null)
  useEffect(() => {
    if (h.archived) return
    let alive = true
    window.larp
      .facts(h.id)
      .then((f) => alive && setFacts(f))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [h.id, h.archived, h.status, h.running, h.verified?.at, h.pr?.state])
  return facts
}

/** What Atlas ADE observed beside what the lead asserted, the gate log, and archive. */
function Details({ h, run }: { h: Session; run: (p: Promise<unknown>) => void }) {
  const facts = useFacts(h)
  const [reason, setReason] = useState<string | null>(null)
  const pr = facts?.pr ?? h.pr ?? null
  const mismatch = claimsMerge({ last: h.last, pr })
  return (
    <div data-helper-details className="mt-1 space-y-1.5 text-[11.5px]">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="mb-0.5 text-fg-3">Observed by Atlas ADE</div>
          <div className={mismatch ? 'text-[var(--bad-text)]' : 'text-fg-2'}>
            {pr ? `PR #${pr.number} ${pr.state}` : 'No pull request'}
            {facts?.checks ? ` · CI ${checksText(facts.checks)}` : ''}
            {mismatch ? ' · the report says merged' : ''}
          </div>
        </div>
        <div>
          <div className="mb-0.5 text-fg-3">Checked by its lead</div>
          <div className="text-fg-2">{h.verified?.evidence ?? 'Not verified'}</div>
        </div>
      </div>
      {h.archiveReason && <p className="text-fg-3">Archived unverified: {h.archiveReason}</p>}
      <GateLog h={h} />
      {!h.archived && (
        <div className="flex items-center gap-1">
          <Act onClick={() => (h.verified ? run(window.larp.archiveHelper(h.id)) : setReason((r) => (r == null ? '' : null)))} icon={<Archive size={11} />}>
            Archive
          </Act>
        </div>
      )}
      {reason != null && (
        <Inline
          placeholder="Not verified yet. Why archive it?"
          value={reason}
          onChange={setReason}
          onSubmit={() => {
            if (!reason.trim()) return
            run(window.larp.archiveHelper(h.id, true, reason))
            setReason(null)
          }}
          action="Archive anyway"
        />
      )}
    </div>
  )
}

const checksText = (c: NonNullable<HelperFacts['checks']>): string =>
  c.failed ? `${c.failed} failing (${c.failing.join(', ')})` : c.pending ? `${c.pending} pending` : `${c.passed} passed`

/**
 * Who opened which gate and whether the step ran, newest first: the user reads in the morning what a standing
 * approval let through at night. Openings from before the log (an open gate without an entry) show as well.
 */
function GateLog({ h }: { h: Session }) {
  const log = [...(h.gateLog ?? [])].reverse().slice(0, 6)
  const unlogged = (h.gates ?? []).filter((g) => g.open && !log.some((e) => e.gate === g.name && e.at === g.open!.at))
  if (!log.length && !unlogged.length) return <p className="text-fg-3">{h.gates?.length ? `Gated: ${h.gates.map((g) => g.name).join(', ')}. None opened yet.` : 'No gates.'}</p>
  return (
    <ul data-gate-log className="space-y-0.5 text-fg-3">
      {unlogged.map((g) => (
        <li key={g.name} className="flex min-w-0 items-center gap-1.5">
          <KeyRound size={11} className="shrink-0 text-[var(--warn)]" />
          <span className="font-medium text-fg-2">{g.name}</span> open for one run, by {openerText(g.open!)}
        </li>
      ))}
      {log.map((e) => (
        <li key={`${e.gate}-${e.at}`} className="flex min-w-0 items-center gap-1.5">
          {e.by === 'rule' ? <ShieldCheck size={11} className="shrink-0 text-[var(--ok)]" /> : <KeyRound size={11} className="shrink-0 text-[var(--warn)]" />}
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

/** "<helper> asks to run a gated step", with Go and Hold. Go opens the gate once; its lead gets the user's words. */
function GateAsk({ h, gate, run }: { h: Session; gate: string; run: (p: Promise<unknown>) => void }) {
  const [words, setWords] = useState('')
  const g = h.gates?.find((x) => x.name === gate)
  return (
    <div data-gate-card onClick={(e) => e.stopPropagation()} className="mt-2 cursor-default rounded-lg border border-[var(--warn)]/50 bg-[var(--warn)]/[0.06] px-3 py-2">
      <div className="flex items-center gap-1.5 text-[12px] font-medium">
        <ShieldAlert size={12} className="text-[var(--warn-text)]" />
        Asks to run the gated step “{gate}”
      </div>
      <p className="mt-1 text-[12px] text-fg-2">{h.asking?.question}</p>
      {g && (g.about ? <p className="mt-0.5 text-[11.5px] text-fg-3">Gated: {g.about}</p> : <p className="mt-0.5 font-mono text-[10.5px] text-fg-3">{g.pattern}</p>)}
      <div className="mt-2 flex items-center gap-1.5">
        <input
          value={words}
          onChange={(e) => setWords(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && run(window.larp.openGate(h.id, gate, words.trim() || 'Go'))}
          placeholder="Your words for its lead (optional)"
          className="h-7 min-w-0 flex-1 rounded-md border border-line bg-surface-2/60 px-2 text-[12px] outline-none placeholder:text-fg-3 focus:border-[var(--ring)]"
        />
        <Hint label="Opens the gate for one run of the step">
          <button
            onClick={() => run(window.larp.openGate(h.id, gate, words.trim() || 'Go'))}
            className="flex h-7 items-center gap-1 rounded-md bg-fg px-2.5 text-[12px] font-medium text-[var(--bg)] hover:opacity-90"
          >
            <Check size={11} /> Go
          </button>
        </Hint>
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
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg-2"
    >
      {icon}
      {children}
    </button>
  )
}

function Inline({ placeholder, value, onChange, onSubmit, action }: { placeholder: string; value: string; onChange: (v: string) => void; onSubmit: () => void; action: string }) {
  return (
    <div className="flex items-center gap-1.5">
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

/**
 * Gates the lead's helpers wait on, over the lead's composer. A helper's card can sit far up a long chat, out of
 * the rows it shows, and a gate only the user opens must stay in reach.
 */
export function HelperGates({ lead, sessions }: { lead: string; sessions: Record<string, Session> }) {
  const asks = Object.values(sessions).filter((h) => h.parent === lead && !h.archived && h.asking?.gate && !h.asking.answer)
  const [err, setErr] = useState<string | null>(null)
  const run = (p: Promise<unknown>): void => {
    setErr(null)
    p.catch((e: Error) => setErr(errText(e)))
  }
  return (
    <Reveal show={asks.length > 0}>
      <div data-helper-gates className="mb-1.5 space-y-1">
        {asks.map((h) => (
          <div key={h.id} className="flex min-w-0 items-center gap-2 rounded-xl border border-[var(--warn)]/50 bg-[var(--warn)]/[0.06] px-3 py-1.5 text-[12px]">
            <ShieldAlert size={12} className="shrink-0 text-[var(--warn-text)]" />
            <button onClick={() => showTab(h.id)} className="min-w-0 truncate text-left text-fg-2 hover:text-fg">
              <span className="font-medium text-fg">{h.key ?? h.name}</span> asks to run the gated step “{h.asking!.gate}”
            </button>
            <span className="ml-auto flex shrink-0 items-center gap-1">
              <button
                onClick={() => run(window.larp.openGate(h.id, h.asking!.gate!, 'Go'))}
                className="flex h-6 items-center gap-1 rounded-md bg-fg px-2 text-[11.5px] font-medium text-[var(--bg)] hover:opacity-90"
              >
                <Check size={11} /> Go
              </button>
              <button
                onClick={() => run(window.larp.holdGate(h.id, h.asking!.gate!, 'Hold'))}
                className="flex h-6 items-center gap-1 rounded-md border border-line px-2 text-[11.5px] text-fg-2 hover:bg-surface-2"
              >
                <Hand size={11} /> Hold
              </button>
            </span>
          </div>
        ))}
        {err && <p className="px-1 text-[11.5px] text-[var(--bad-text)]">{err}</p>}
      </div>
    </Reveal>
  )
}
