// The small pieces every setup step is built from: fields the blobs look at, a command to copy, a status
// badge, a list to pick one from, buttons. Everything renders inline: the intro's overlay sits above any portal.
import { Hint } from '@/components/ui/tooltip'
import { ArrowRight, Check, CircleAlert, CircleDashed, Copy } from 'lucide-react'
import { createContext, type ReactNode, useContext, useState } from 'react'
import { cn } from '@/lib/utils'
import { Dots } from '@/components/dots/Dots'
import type { LookTarget, Reaction } from '../intro/blobs'

/** The blobs as the steps use them: where to look, how to react. Quiet under reduced motion. */
export interface Look {
  lookAt(t: LookTarget): void
  react(r: Reaction): Promise<void>
}

export const LookContext = createContext<Look>({ lookAt: () => {}, react: async () => {} })
export const useLook = (): Look => useContext(LookContext)

/** An IPC error without Electron's "Error invoking remote method …" prefix. */
export const errText = (e: unknown): string =>
  String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const input =
  'h-9 w-full rounded-lg border border-line-strong bg-surface-2/60 px-3 text-[13px] text-fg outline-none transition-[border-color,box-shadow] placeholder:text-fg-3 focus:border-[var(--ring)] focus:ring-[3px] focus:ring-[var(--accent-soft)] disabled:opacity-60'

export function Field({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  mono,
  autoFocus,
  onEnter,
  disabled,
  hint,
  name
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  type?: 'text' | 'password' | 'email' | 'url'
  mono?: boolean
  autoFocus?: boolean
  onEnter?: () => void
  disabled?: boolean
  hint?: ReactNode
  name?: string
}) {
  const look = useLook()
  return (
    <label className="block">
      <span className="mb-1 block text-[11.5px] font-medium text-fg-2">{label}</span>
      <input
        name={name}
        type={type}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        spellCheck={false}
        autoComplete="off"
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value)
          look.lookAt(e.target)
        }}
        onFocus={(e) => look.lookAt(e.target)}
        onBlur={() => look.lookAt(null)}
        onKeyDown={(e) => e.key === 'Enter' && onEnter?.()}
        className={cn(input, mono && 'font-mono text-[12.5px]')}
      />
      {hint && <span className="mt-1 block text-[11.5px] leading-relaxed text-fg-3">{hint}</span>}
    </label>
  )
}

/** A shell command with a copy button. */
export function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="group flex items-center gap-2 rounded-lg border border-line bg-surface-2 py-1 pr-1 pl-3">
      <Hint label={text}>
        <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-fg select-text">{text}</code>
      </Hint>
      <button
        onClick={() => {
          window.wusel.copy(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1400)
        }}
        className="flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
      >
        {copied ? <Check size={13} className="text-[#30a46c]" /> : <Copy size={13} />}
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

export type Tone = 'ok' | 'warn' | 'off' | 'busy'

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex h-[22px] shrink-0 items-center gap-1 rounded-full px-2 text-[11.5px] font-medium ring-1 ring-inset',
        tone === 'ok' && 'bg-[#30a46c]/10 text-[#2b9a64] ring-[#30a46c]/20 dark:text-[#4cc38a] dark:ring-[#4cc38a]/20',
        tone === 'warn' && 'bg-[var(--amber)]/10 text-[var(--amber)] ring-[var(--amber)]/22',
        tone === 'off' && 'bg-surface-2 text-fg-3 ring-line',
        tone === 'busy' && 'bg-brand-soft text-brand ring-brand/20'
      )}
    >
      {tone === 'ok' && <Check size={12} strokeWidth={2.5} />}
      {tone === 'warn' && <CircleAlert size={12} />}
      {tone === 'off' && <CircleDashed size={12} />}
      {tone === 'busy' && <Dots kind="spin" grid={3} size={11} label="working" />}
      {children}
    </span>
  )
}

/**
 * A stand-in for text that is still loading: the text itself is there, transparent on a grey bar, so the line
 * is as tall and about as wide as the real one will be.
 */
export function Bone({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span aria-hidden className={cn('skel', className)}>
      {children}
    </span>
  )
}

/** A status chip's stand-in. */
export const BadgeBone = ({ width = 64 }: { width?: number }) => (
  <span aria-hidden className="skel inline-block h-[22px] shrink-0 rounded-full" style={{ width }} />
)

/** A row with a name, a mono line under it and a status chip, loading: as tall as the agent and board rows. */
export function RowBone({ name, line, icon }: { name: string; line: string; icon?: boolean }) {
  return (
    <Row>
      <div className="flex items-center gap-3">
        {icon && <span aria-hidden className="skel size-8 shrink-0 rounded-lg" />}
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">
            <Bone>{name}</Bone>
          </div>
          <div className="truncate font-mono text-[11px]">
            <Bone>{line}</Bone>
          </div>
        </div>
        <BadgeBone />
      </div>
    </Row>
  )
}

/** A bordered row of a list (an agent, an account, a board). */
export function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-xl border border-line bg-surface px-3.5 py-3', className)}>{children}</div>
}

export function Pick<T extends string | number>({
  options,
  value,
  onChange
}: {
  options: { value: T; label: ReactNode; detail?: ReactNode }[]
  value: T | null
  onChange: (v: T) => void
}) {
  return (
    <div role="radiogroup" className="max-h-[164px] space-y-1 overflow-y-auto rounded-xl border border-line bg-surface-2/40 p-1">
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={String(o.value)}
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--ring)]',
              on ? 'bg-surface shadow-[var(--shadow-card)]' : 'hover:bg-hover'
            )}
          >
            <span className={cn('grid size-4 shrink-0 place-items-center rounded-full border', on ? 'border-brand bg-brand' : 'border-line-strong')}>
              {on && <span className="size-1.5 rounded-full bg-white" />}
            </span>
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg">{o.label}</span>
            {o.detail && <span className="shrink-0 font-mono text-[11px] text-fg-3">{o.detail}</span>}
          </button>
        )
      })}
    </div>
  )
}

export function Btn({
  kind = 'secondary',
  children,
  className,
  ...props
}: React.ComponentProps<'button'> & { kind?: 'primary' | 'secondary' | 'ghost' | 'danger' }) {
  return (
    <button
      {...props}
      className={cn(
        'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3.5 text-[12.5px] font-medium outline-none transition-[background-color,opacity,transform] focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-surface active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50',
        kind === 'primary' && 'bg-brand text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.16),0_1px_2px_rgb(0_0_0/0.2)] hover:bg-brand/90',
        kind === 'secondary' && 'border border-line-strong bg-surface text-fg shadow-[var(--shadow-card)] hover:bg-hover',
        kind === 'ghost' && 'text-fg-2 hover:bg-hover hover:text-fg',
        kind === 'danger' && 'bg-[#e5484d] text-white shadow-[0_1px_2px_rgb(0_0_0/0.2)] hover:bg-[#e5484d]/90',
        className
      )}
    >
      {children}
    </button>
  )
}

export function ErrorText({ children }: { children: ReactNode }) {
  return <p className="text-[12px] leading-relaxed break-words text-[#e5484d] select-text">{children}</p>
}

/** Title and one line under it, at the top of a step. */
export function Head({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-4">
      <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-fg">{title}</h2>
      <p className="mt-1 text-[12.5px] leading-relaxed text-pretty text-fg-2">{children}</p>
    </div>
  )
}

export interface Nav {
  back?: () => void
  next: () => void
}

/** The row of buttons under a step. `primary` replaces Continue (a step that saves first). */
export function Foot({ nav, primary, skip = true }: { nav: Nav; primary?: ReactNode; skip?: boolean }) {
  return (
    <div className="-mx-6 mt-6 -mb-6 flex items-center gap-2 border-t border-line bg-surface-2/50 px-6 py-3.5">
      {nav.back && (
        <Btn kind="ghost" onClick={nav.back}>
          Back
        </Btn>
      )}
      <div className="ml-auto flex items-center gap-2">
        {skip && (
          <Btn kind="ghost" onClick={nav.next}>
            Skip
          </Btn>
        )}
        {primary ?? (
          <Btn kind="primary" onClick={nav.next} autoFocus>
            Continue <ArrowRight size={14} />
          </Btn>
        )}
      </div>
    </div>
  )
}

const quiet: Look = { lookAt: () => {}, react: async () => {} }
const looks = new WeakMap<object, Look>()

/** The blobs for the steps; one object per stage, and nothing moves under reduced motion. */
export function lookOf(b: { lookAt(t: LookTarget): void; react(r: Reaction): Promise<void> }): Look {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return quiet
  let l = looks.get(b)
  if (!l) {
    l = { lookAt: (t) => b.lookAt(t), react: (r) => b.react(r) }
    looks.set(b, l)
  }
  return l
}
