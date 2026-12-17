import { AppWindow, Check, ChevronDown, ChevronLeft, ChevronRight, Settings2, SquareTerminal } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Dialog, Form, FormRow } from '../../../../shared/screen.mts'
import { actionRows, dialogParagraphs, formText, selectOptions, settingRows } from '@/lib/dialogcard.mts'
import { Switch } from '@/settings/ui'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from './ui/dropdown-menu'

const SHELL = 'mb-2 overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-lift)]'
const TILE = 'mt-px grid size-7 shrink-0 place-items-center rounded-lg'

function Head({ icon, label, title }: { icon: ReactNode; label: string; title: string | null }) {
  return (
    <div className="flex items-start gap-3 px-3.5 pt-3 pb-2">
      <span className={[TILE, 'bg-[var(--warn)]/[0.13] text-[var(--warn-text)]'].join(' ')}>{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-[11.5px] leading-[1.5] font-medium text-fg-2">{label}</div>
        {title && <div className="mt-0.5 text-[13.5px] leading-[1.45] font-medium text-fg [overflow-wrap:anywhere]">{title}</div>}
      </div>
    </div>
  )
}

/** A select row: the recorded values in a menu, or a step either way when Atlas ADE does not know them. */
function Select({ r, disabled, onPick, onStep }: { r: FormRow; disabled: boolean; onPick: (v: string) => void; onStep: (d: 1 | -1) => void }) {
  const options = selectOptions(r)
  if (options.length < 2)
    return (
      <span className="flex items-center gap-0.5">
        <button aria-label="Previous" disabled={disabled} onClick={() => onStep(-1)} className="grid size-6 place-items-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg disabled:opacity-50">
          <ChevronLeft size={13} />
        </button>
        <span className="min-w-14 text-center text-[12.5px] text-fg">{r.value}</span>
        <button aria-label="Next" disabled={disabled} onClick={() => onStep(1)} className="grid size-6 place-items-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg disabled:opacity-50">
          <ChevronRight size={13} />
        </button>
      </span>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={r.label}
        className="flex h-7 items-center gap-1.5 rounded-lg border border-line-strong bg-surface-2/60 pr-1.5 pl-2.5 text-[12.5px] text-fg outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50"
      >
        {r.value}
        <ChevronDown size={13} className="text-fg-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuRadioGroup value={r.value ?? ''} onValueChange={onPick}>
          {options.map((o) => (
            <DropdownMenuRadioItem key={o} value={o} className="text-[12.5px]">
              {o}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * One of Claude Code's settings dialogs (the auto mode setup) as a card: switches, selects and its buttons. Every
 * change goes into the terminal as the keys Claude Code takes, and the card shows what its screen says back.
 */
export function FormCard({
  f,
  busy,
  onToggle,
  onSelect,
  onStep,
  onAction,
  onCancel,
  onTerminal
}: {
  f: Form
  /** Keys are on their way: the card waits for the screen. */
  busy: boolean
  onToggle: (r: FormRow) => void
  onSelect: (r: FormRow, value: string) => void
  onStep: (r: FormRow, d: 1 | -1) => void
  onAction: (r: FormRow) => void
  onCancel: () => void
  onTerminal: () => void
}) {
  const text = formText(f)
  return (
    <div data-dialog-card="form" className={[SHELL, 'border-[var(--warn)]/45'].join(' ')}>
      <Head icon={<Settings2 size={15} />} label="Claude Code asks" title={f.title} />
      {text && <p className="px-3.5 pb-2.5 text-[12.5px] leading-[1.5] text-fg-2">{text}</p>}
      <div className="mx-3.5 mb-2.5 divide-y divide-line rounded-lg border border-line">
        {settingRows(f).map((r) => (
          <div key={r.i} data-row={r.i} className="flex min-h-10 items-center gap-3 px-3 py-1.5">
            <span className="min-w-0 flex-1 text-[13px] leading-[1.45] text-fg">{r.label}</span>
            {r.control === 'toggle' ? (
              <Switch label={r.label} on={/^on$/i.test(r.value ?? '')} disabled={busy} onChange={() => onToggle(r)} />
            ) : (
              <Select r={r} disabled={busy} onPick={(v) => onSelect(r, v)} onStep={(d) => onStep(r, d)} />
            )}
          </div>
        ))}
      </div>
      <div className="flex min-h-9 items-center gap-2 px-3.5 pt-0.5 pb-2.5">
        <button onClick={onTerminal} className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg">
          <SquareTerminal size={13} />
          Show terminal
        </button>
        <span className="flex-1" />
        <button onClick={onCancel} disabled={busy} className="h-7 rounded-lg px-3 text-[12px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-50">
          Skip
        </button>
        {actionRows(f).map((r) => (
          <button
            key={r.i}
            onClick={() => onAction(r)}
            disabled={busy}
            className="flex h-7 items-center gap-1.5 rounded-lg bg-brand px-3 text-[12px] font-medium text-on-brand transition-opacity outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface)] disabled:opacity-60"
          >
            <Check size={13} />
            {r.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * A dialog of Claude Code's that Atlas ADE cannot read: its text and the way to the terminal, where the user answers it.
 * Atlas ADE types nothing into the session while it is up.
 */
export function DialogCard({ d, onTerminal }: { d: Dialog; onTerminal: () => void }) {
  const paras = dialogParagraphs(d)
  return (
    <div data-dialog-card="unknown" className={[SHELL, 'border-[var(--warn)]/45'].join(' ')}>
      <Head icon={<AppWindow size={15} />} label="Claude Code shows a dialog" title={d.title} />
      {paras.length > 0 && (
        <div className="mx-3.5 mb-2.5 flex max-h-56 flex-col gap-2 overflow-y-auto rounded-lg border border-line bg-surface-2 px-3 py-2 text-[12.5px] leading-[1.5] text-fg-2 [overflow-wrap:anywhere]">
          {paras.map((p, k) => (
            <p key={k}>
              {p.map((l, j) => (
                <span key={j} className="block">
                  {l}
                </span>
              ))}
            </p>
          ))}
        </div>
      )}
      <div className="flex min-h-9 items-center gap-3 px-3.5 pt-0.5 pb-2.5">
        <span className="min-w-0 flex-1 text-[11px] leading-[1.4] text-fg-3">
          Answer it in the terminal: {d.hint}. Atlas ADE holds its own messages until it closes.
        </span>
        <button
          onClick={onTerminal}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-brand px-3 text-[12px] font-medium text-on-brand transition-opacity outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          <SquareTerminal size={13} />
          Show terminal
        </button>
      </div>
    </div>
  )
}
