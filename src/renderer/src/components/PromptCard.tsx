import { Check, Copy, CornerDownLeft, FilePen, FolderLock, ListChecks, MessageCircleQuestion, PencilLine, ShieldQuestion, SquareTerminal, Timer, X } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { type Choice, deadline, type Prompt } from '../../../../shared/screen.mts'
import type { PendingCall } from '../../../../shared/pending.mts'
import { bodyLines, cardKey, headOf, hintOf, type Kind, type Look, lookOf, promptKey, promptKind, rowsOf } from '@/lib/promptcard.mts'
import { Countdown } from './Countdown'

/** A command's first lines before "Show all". */
const COMMAND_LINES = 8
/** How long a picked row shows as picked if the prompt does not go (Claude Code did not take the key). */
const PICKED_MS = 1500

const TONE: Record<Kind, { border: string; tile: string }> = {
  question: { border: 'border-brand/35', tile: 'bg-brand-soft text-brand' },
  plan: { border: 'border-brand/35', tile: 'bg-brand-soft text-brand' },
  permission: { border: 'border-[var(--warn)]/45', tile: 'bg-[var(--warn)]/[0.13] text-[var(--warn-text)]' },
  trust: { border: 'border-[var(--warn)]/45', tile: 'bg-[var(--warn)]/[0.13] text-[var(--warn-text)]' }
}

function KindIcon({ kind, label }: { kind: Kind; label: string }) {
  const size = 15
  if (kind === 'question') return <MessageCircleQuestion size={size} />
  if (kind === 'plan') return <ListChecks size={size} />
  if (kind === 'trust') return <FolderLock size={size} />
  if (/\b(file|edit|write)\b/i.test(label)) return <FilePen size={size} />
  if (/\b(bash|command|shell)\b/i.test(label)) return <SquareTerminal size={size} />
  return <ShieldQuestion size={size} />
}

/** A key as a keycap: the digit that picks a row. */
function Keycap({ children }: { children: ReactNode }) {
  return (
    <kbd className="grid h-[19px] min-w-[19px] shrink-0 place-items-center rounded-[5px] border border-line-strong bg-surface px-1 font-mono text-[10.5px] font-medium text-fg-2 shadow-[inset_0_-1px_0_var(--border-strong)]">
      {children}
    </kbd>
  )
}

/** The mark in front of a row: its digit, a tick box in a multi-select, or a sign of what it does. */
function Lead({ c, look, multi }: { c: Choice; look: Look; multi: boolean }) {
  if (multi && !c.other)
    return (
      <span
        className={[
          'grid size-[17px] shrink-0 place-items-center rounded-[5px] border transition-colors',
          c.checked ? 'border-brand bg-brand text-on-brand' : 'border-line-strong bg-surface'
        ].join(' ')}
      >
        {c.checked && <Check size={11} strokeWidth={3} />}
      </span>
    )
  if (c.n) return <Keycap>{c.n}</Keycap>
  const icon = look.tone === 'no' ? <X size={12} /> : look.tone === 'other' ? <PencilLine size={12} /> : <Check size={12} />
  return <span className="grid h-[19px] w-[19px] shrink-0 place-items-center text-fg-3">{icon}</span>
}

/** A prompt of Claude Code's (permission, question, plan, folder trust) as a card with its choices. */
export function PromptCard({
  sid,
  p,
  call,
  all,
  setAll,
  onPick,
  onCancel,
  typed,
  hi,
  setHi
}: {
  /** The session, for the rows' ids (the composer points at the highlighted one). */
  sid: string
  p: Prompt
  /** The command the prompt is about, whole, from the transcript; null: show what the screen holds. */
  call: PendingCall | null
  /** The whole command is unfolded. */
  all: boolean
  setAll: (all: boolean) => void
  onPick: (c: Choice) => void
  /** Esc: Claude Code's cancel. */
  onCancel: () => void
  /** What is in the composer: the answer for "Type something else". */
  typed: string
  /** The highlighted row (a choice's index), moved by the arrows in the composer or by the focus here. */
  hi: number | null
  setHi: (i: number | null) => void
}) {
  const kind = promptKind(p)
  const tone = TONE[kind]
  const lines = call ? call.command.replace(/\n+$/, '').split('\n') : []
  const more = !all && lines.length > COMMAND_LINES
  const head = headOf(p, kind, call?.description ?? null)
  // A prompt cut at the top has lost the row that names its agent; the call's transcript still does.
  const from = p.from ?? (call?.agent ? `the ${call.agent} agent` : null)
  const rows = rowsOf(p)
  const submit = p.choices.find((c) => c.submit) ?? null
  const ticked = p.choices.filter((c) => c.checked).length
  const answer = typed.trim()
  // The screen redraws the countdown every second; the card keeps one deadline and ticks on its own.
  const blocks = useRef<{ at: number; about: boolean } | null>(null)
  blocks.current = deadline(p, blocks.current)
  const box = useRef<HTMLDivElement>(null)
  const [copied, setCopied] = useState(false)
  // The row I picked shows as picked while the card leaves.
  const [picked, setPicked] = useState<number | null>(null)
  const sig = promptKey(p)
  useEffect(() => setPicked(null), [sig])
  useEffect(() => {
    if (picked == null) return
    const t = setTimeout(() => setPicked(null), PICKED_MS)
    return () => clearTimeout(t)
  }, [picked])

  const pick = (c: Choice): void => {
    // A tick in a multi-select and "type your own" without text keep the card: nothing to show as picked.
    const stays = (p.multi && !c.submit && !c.other) || (c.other && !answer)
    if (!stays) setPicked(c.i)
    onPick(c)
  }
  const focusRow = (i: number): void => box.current?.querySelector<HTMLElement>(`[data-choice="${i}"]`)?.focus()
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-choice]')
    if (!el) return
    const act = cardKey(e, Number(el.dataset.choice), p)
    if (!act) return
    e.preventDefault()
    if ('focus' in act) focusRow(act.focus)
    else if ('pick' in act) {
      const c = p.choices.find((x) => x.i === act.pick)
      if (c) pick(c)
    } else onCancel()
  }
  // One row takes the Tab stop: the highlighted one, else the first.
  const stop = hi ?? p.choices[0]?.i

  const copy = (): void => {
    if (!call) return
    window.larp.copy(call.command)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  const row = (c: Choice) => {
    const look = lookOf(kind, c)
    const active = hi === c.i
    const done = picked === c.i
    const field = c.other && !answer
    return (
      <button
        key={c.i}
        id={`pc-${sid}-${c.i}`}
        data-choice={c.i}
        data-active={active || undefined}
        data-tone={look.tone}
        tabIndex={stop === c.i ? 0 : -1}
        onFocus={() => setHi(c.i)}
        onClick={() => pick(c)}
        className={[
          'group/row flex w-full min-w-0 items-start gap-2.5 rounded-lg border px-2.5 py-[7px] text-left transition-colors outline-none',
          'focus-visible:border-[var(--ring)] focus-visible:ring-2 focus-visible:ring-[var(--ring)]/40 data-[active]:border-[var(--ring)]',
          done
            ? 'border-brand/50 bg-brand-soft'
            : field
              ? 'border-dashed border-line-strong hover:border-[var(--ring)] hover:bg-surface-2'
              : c.other
                ? 'border-brand/35 bg-brand-soft hover:border-brand/55'
                : look.recommended
                  ? 'border-brand/30 bg-brand-soft/70 hover:border-brand/50 hover:bg-brand-soft'
                  : look.tone === 'yes'
                    ? 'border-line-strong bg-surface-2/60 hover:bg-surface-2'
                    : look.tone === 'no'
                      ? 'border-transparent hover:border-[var(--bad)]/30 hover:bg-[var(--bad)]/[0.06]'
                      : 'border-transparent hover:border-line hover:bg-surface-2',
          active && !done ? 'bg-surface-2' : ''
        ].join(' ')}
      >
        <span className="mt-px">
          <Lead c={c} look={look} multi={p.multi} />
        </span>
        <span className="min-w-0 flex-1">
          {c.other ? (
            answer ? (
              <>
                <span className="block text-[13px] leading-[1.45] font-medium text-fg">Send your answer</span>
                <span className="mt-0.5 block truncate text-[12px] leading-[1.45] text-fg-2">“{answer}”</span>
              </>
            ) : (
              <>
                <span className="block text-[13px] leading-[1.45] font-medium text-fg-2">Type your own answer</span>
                <span className="mt-0.5 block text-[12px] leading-[1.45] text-fg-3">In the box below, then press enter</span>
              </>
            )
          ) : (
            <>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span
                  className={[
                    'text-[13px] leading-[1.45] font-medium [overflow-wrap:anywhere]',
                    look.tone === 'no' ? 'text-fg group-hover/row:text-[var(--bad-text)]' : 'text-fg'
                  ].join(' ')}
                >
                  {look.title}
                </span>
                {look.recommended && (
                  <span className="rounded-full border border-brand/30 bg-brand-soft px-1.5 py-px text-[10.5px] leading-[1.4] font-medium text-brand">
                    Recommended
                  </span>
                )}
              </span>
              {look.note && <span className="mt-0.5 block text-[12px] leading-[1.45] text-fg-3 [overflow-wrap:anywhere]">{look.note}</span>}
            </>
          )}
        </span>
        {done ? (
          <Check size={14} className="mt-[3px] shrink-0 text-brand" />
        ) : (
          c.other && answer && <CornerDownLeft size={14} className="mt-[3px] shrink-0 text-brand" />
        )}
      </button>
    )
  }

  const shown = call ? [] : bodyLines(p.body)
  const body = shown.length ? shown : null
  const question = kind === 'question' ? p.question : null
  return (
    <div
      ref={box}
      data-prompt-card
      data-kind={kind}
      onKeyDown={onKeyDown}
      className={['mb-2 overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-lift)]', tone.border].join(' ')}
    >
      <div className="flex items-start gap-3 px-3.5 pt-3 pb-2.5">
        <span className={['mt-px grid size-7 shrink-0 place-items-center rounded-lg', tone.tile].join(' ')}>
          <KindIcon kind={kind} label={p.title ?? ''} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-1.5 text-[11.5px] leading-[1.5]">
            <span className="shrink-0 font-medium text-fg-2">{head.label}</span>
            {kind === 'question' && head.title && <span className="min-w-0 truncate text-fg-3">· {head.title}</span>}
            {from && <span className="min-w-0 truncate text-fg-3">· from {from}</span>}
          </div>
          {question ? (
            <div className="mt-0.5 text-[14px] leading-[1.45] font-medium text-fg [overflow-wrap:anywhere]">{question}</div>
          ) : (
            kind !== 'question' &&
            head.title && <div className="mt-0.5 text-[13.5px] leading-[1.45] font-medium text-fg [overflow-wrap:anywhere]">{head.title}</div>
          )}
        </div>
      </div>
      <div className="px-3.5 empty:hidden">
        {call && (
          <div className="relative mb-2.5 overflow-hidden rounded-lg border border-line bg-surface-2">
            <pre
              className={[
                'overflow-y-auto py-2 pr-10 pl-3 font-mono text-[12px] leading-[1.55] whitespace-pre-wrap text-fg [overflow-wrap:anywhere]',
                all ? 'max-h-96' : 'max-h-48'
              ].join(' ')}
            >
              {(more ? lines.slice(0, COMMAND_LINES) : lines).join('\n')}
            </pre>
            <button
              onClick={copy}
              aria-label={copied ? 'Copied' : 'Copy command'}
              tabIndex={-1}
              className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md text-fg-3 transition-colors hover:bg-surface hover:text-fg"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
            </button>
            {lines.length > COMMAND_LINES && (
              <button
                onClick={() => setAll(!all)}
                tabIndex={-1}
                className="w-full border-t border-line px-3 py-1 text-left text-[11.5px] text-fg-3 transition-colors hover:bg-surface hover:text-fg-2"
              >
                {all ? 'Show fewer lines' : `Show all ${lines.length} lines`}
              </button>
            )}
          </div>
        )}
        {!call && p.cut && !!p.hidden && (
          <div className="mb-2 text-[12px] leading-[1.45] text-fg-3">
            This prompt is taller than Claude Code's screen: {p.hidden} lines above are cut off. Read it whole in the terminal.
          </div>
        )}
        {body && kind === 'trust' ? (
          <div className="mb-2.5">
            <div className="rounded-lg border border-line bg-surface-2 px-3 py-1.5 font-mono text-[12px] leading-[1.55] text-fg [overflow-wrap:anywhere]">
              {body[0].trim()}
            </div>
            {body.slice(1).some((l) => l.trim()) && (
              <p className="mt-2 text-[12.5px] leading-[1.5] text-fg-2">
                {body
                  .slice(1)
                  .map((l) => l.trim())
                  .filter(Boolean)
                  .join(' ')}
              </p>
            )}
          </div>
        ) : (
          body && (
            <pre
              className={[
                'mb-2.5 max-h-48 overflow-y-auto rounded-lg border border-line bg-surface-2 px-3 py-2 text-[12px] leading-[1.55] whitespace-pre-wrap text-fg [overflow-wrap:anywhere]',
                kind === 'plan' ? 'font-sans text-[12.5px]' : 'font-mono'
              ].join(' ')}
            >
              {body.join('\n')}
            </pre>
          )
        )}
        {p.reason && <div className="mb-2.5 border-l-2 border-[var(--warn)]/60 pl-2.5 text-[12.5px] leading-[1.45] text-fg-2">{p.reason}</div>}
        {blocks.current && (
          <div className="mb-2.5 flex items-start gap-1.5 text-[12px] leading-[1.45] text-[var(--warn-text)]">
            <Timer className="mt-[2px] size-3.5 shrink-0" />
            <span>
              <span className="font-medium">
                <Countdown at={blocks.current.at} about={blocks.current.about} prefix="Blocks in" />
              </span>
              . If nobody answers, Claude Code refuses the request and tells Claude.
            </span>
          </div>
        )}
        {kind !== 'question' && p.question && <div className="mb-1.5 text-[13.5px] leading-[1.45] font-medium text-fg">{p.question}</div>}
      </div>
      <div role="group" aria-label={p.question ?? head.label} className="flex flex-col gap-1 px-2 pb-1">
        {rows.map(row)}
      </div>
      <div className="flex min-h-9 items-center gap-3 px-3.5 pt-0.5 pb-2">
        <span className="min-w-0 flex-1 text-[11px] leading-[1.4] text-fg-3">{hintOf(p)}</span>
        {submit && (
          <button
            id={`pc-${sid}-${submit.i}`}
            data-choice={submit.i}
            data-active={hi === submit.i || undefined}
            tabIndex={stop === submit.i ? 0 : -1}
            onFocus={() => setHi(submit.i)}
            onClick={() => pick(submit)}
            className="flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-brand px-3 text-[12px] font-medium text-on-brand transition-opacity outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface)] data-[active]:ring-2 data-[active]:ring-[var(--ring)] data-[active]:ring-offset-1 data-[active]:ring-offset-[var(--surface)]"
          >
            {picked === submit.i && <Check size={13} />}
            Submit
            <span className="rounded-full bg-[var(--surface)]/25 px-1.5 text-[11px] tabular-nums">{ticked}</span>
          </button>
        )}
      </div>
    </div>
  )
}
