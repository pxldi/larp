// The two menus at the bottom right of the input box: how full the context is (click for the details and
// the auto-compact window), and which model at which effort.
import { Check, ChevronDown, Minimize2, RotateCcw, Sparkles } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useEffect, useMemo, useState } from 'react'
import type { TranscriptItem } from '../../../../shared/protocol'

type Usage = Extract<TranscriptItem, { k: 'usage' }>

/** How big a model's context window is (Claude 5 models have a million tokens). */
export const windowOf = (model: string): number => (/-5-|\[1m\]/.test(model) ? 1_000_000 : 200_000)
export const kTokens = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`)
/** claude-opus-5-5 -> Opus 5.5 */
export const modelLabel = (m: string): string =>
  m.replace(/^claude-/, '').replace(/^(\w)(\w*)-(\d+)-(\d+).*$/, (_x, a: string, b: string, v: string, w: string) => `${a.toUpperCase()}${b} ${v}.${w}`)

const panel = 'ad-pop z-50 origin-(--radix-popover-content-transform-origin) p-3.5 outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95'

export function Seg<T extends string | number | null>({
  options,
  value,
  onChange
}: {
  options: { v: T; label: string }[]
  value: T | undefined
  onChange: (v: T) => void
}) {
  return (
    <div className="flex rounded-lg bg-surface-2 p-0.5">
      {options.map((o) => (
        <button
          key={String(o.v)}
          onClick={() => onChange(o.v)}
          className={[
            'h-7 flex-1 rounded-md px-1.5 text-[12px] font-medium transition-colors',
            o.v === value ? 'bg-surface text-fg shadow-[0_1px_2px_rgb(0_0_0/0.12)]' : 'text-fg-3 hover:text-fg-2'
          ].join(' ')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export const COMPACT: { v: number | null; label: string }[] = [
  { v: 200_000, label: '200k' },
  { v: 250_000, label: '250k' },
  { v: 400_000, label: '400k' },
  { v: null, label: 'Auto' }
]

/** Context use as a ring; a click opens what it is made of, how it grew, and when it compacts. */
export function ContextMenu({
  usage,
  history,
  cost,
  compactAt,
  window: size = null,
  autoCompact = true,
  onCompact,
  onRestart
}: {
  usage: Usage
  history: number[]
  cost: number | null
  /** The window this session runs with (null: Claude Code's default). */
  compactAt: number | null
  /** The model's context window as the CLI reports it (agy); null: from the model name (Claude). */
  window?: number | null
  /** LARP's auto-compact setting applies (Claude Code only). */
  autoCompact?: boolean
  onCompact: () => void
  onRestart: () => void
}) {
  const model = size ?? windowOf(usage.model)
  const limit = autoCompact ? Math.min(model, compactAt ?? (model >= 1_000_000 ? 400_000 : model)) : model
  const f = Math.min(1, usage.context / limit)
  const color = f > 0.8 ? 'var(--bad)' : f > 0.6 ? 'var(--warn)' : 'var(--text-2)'
  const r = 6
  const c = 2 * Math.PI * r
  const [cfg, setCfg] = useState<number | null | undefined>(undefined)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (open) void window.larp.config().then((x) => setCfg(x.autoCompactWindow))
  }, [open])
  const p = usage.parts
  const parts = p
    ? [
        { label: 'Cached', v: p.cacheRead, c: 'var(--muted)' },
        { label: 'Written to cache', v: p.cacheWrite, c: '#5e8cf0' },
        { label: 'New input', v: p.input, c: 'var(--accent)' },
        { label: 'Output', v: p.output, c: 'var(--ok)' }
      ]
    : []
  const pending = cfg !== undefined && cfg !== compactAt

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={`Context: ${kTokens(usage.context)}`}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-1.5 text-[11.5px] whitespace-nowrap text-fg-3 tabular-nums transition-colors outline-none hover:bg-surface hover:text-fg-2 data-[state=open]:bg-surface data-[state=open]:text-fg-2"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" className="-rotate-90">
          <circle cx="8" cy="8" r={r} fill="none" stroke="var(--border-strong)" strokeWidth="2" />
          <circle cx="8" cy="8" r={r} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeDasharray={`${Math.max(0.5, f * c)} ${c}`} />
        </svg>
        {kTokens(usage.context)}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="end" sideOffset={8} className={[panel, 'w-[320px]'].join(' ')}>
          <div className="flex items-baseline justify-between">
            <span className="text-[13px] font-semibold text-fg">Context</span>
            <span className="text-[12px] text-fg-3 tabular-nums">
              <span className="font-medium text-fg">{kTokens(usage.context)}</span> of {kTokens(limit)} · {Math.round(f * 100)}%
            </span>
          </div>
          <div className="mt-2.5 flex h-2 overflow-hidden rounded-full bg-surface-2">
            {parts.length
              ? parts.map((x) => <span key={x.label} style={{ width: `${(x.v / limit) * 100}%`, background: x.c }} />)
              : <span style={{ width: `${f * 100}%`, background: color }} />}
          </div>
          {parts.length > 0 && (
            <div className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1">
              {parts.map((x) => (
                <span key={x.label} className="flex items-center gap-1.5 text-[11.5px] text-fg-3">
                  <span className="size-2 rounded-[3px]" style={{ background: x.c }} />
                  {x.label}
                  <span className="ml-auto text-fg-2 tabular-nums">{kTokens(x.v)}</span>
                </span>
              ))}
            </div>
          )}
          {history.length > 2 && <Growth history={history} limit={limit} />}

          {autoCompact && (
          <div className="mt-3.5 border-t border-line pt-3">
            <div className="mb-1.5 flex items-baseline justify-between">
              <span className="text-[12px] font-medium text-fg-2">Auto-compact at</span>
              <span className="text-[11px] text-fg-3">all sessions</span>
            </div>
            <Seg
              options={COMPACT}
              value={cfg}
              onChange={(v) =>
                void window.larp.setConfig({ autoCompactWindow: v }).then((x) => setCfg(x.autoCompactWindow))
              }
            />
            <p className="mt-1.5 text-[11px] leading-[1.45] text-fg-3">
              {cfg === null
                ? "Claude Code's default: on 1M models it compacts near 367k."
                : 'Compacts shortly before this many tokens. Smaller keeps answers sharper and turns cheaper.'}
            </p>
            {pending && (
              <button
                onClick={() => {
                  onRestart()
                  setOpen(false)
                }}
                className="mt-2 flex h-7 w-full items-center justify-center gap-1.5 rounded-lg border border-line-strong text-[12px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                <RotateCcw size={12} /> Restart this session to apply (conversation stays)
              </button>
            )}
          </div>
          )}

          <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
            <span className="text-[11.5px] text-fg-3">{cost != null ? `$${cost.toFixed(2)} so far at API prices` : ''}</span>
            <button
              onClick={() => {
                onCompact()
                setOpen(false)
              }}
              className="flex h-7 items-center gap-1.5 rounded-lg bg-fg px-2.5 text-[12px] font-medium text-[var(--bg)] transition-opacity hover:opacity-90"
            >
              <Minimize2 size={12} /> Compact now
            </button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** Context per turn as a small area chart; drops are compactions. */
function Growth({ history, limit }: { history: number[]; limit: number }) {
  const W = 290
  const H = 44
  const max = Math.max(limit, ...history)
  const pts = useMemo(
    () => history.map((v, i) => [(i / (history.length - 1)) * W, H - (v / max) * (H - 4) - 2] as const),
    [history, max]
  )
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const ly = H - (limit / max) * (H - 4) - 2
  return (
    <div className="mt-3">
      <div className="mb-1 text-[11px] text-fg-3">Over this session</div>
      <svg width={W} height={H} className="block overflow-visible">
        <line x1="0" x2={W} y1={ly} y2={ly} stroke="var(--border-strong)" strokeDasharray="3 3" />
        <path d={`${line} L${W},${H} L0,${H} Z`} fill="var(--accent-soft)" />
        <path d={line} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </div>
  )
}

export const MODELS: { alias: string; name: string }[] = [
  { alias: 'fable', name: 'Fable' },
  { alias: 'opus', name: 'Opus' },
  { alias: 'sonnet', name: 'Sonnet' },
  { alias: 'haiku', name: 'Haiku' }
]
export const EFFORT: { v: string; label: string; note: string; color: string }[] = [
  { v: 'low', label: 'low', note: 'Quick answers, little thinking', color: '#8d93a5' },
  { v: 'medium', label: 'medium', note: 'Balanced', color: '#5e8cf0' },
  { v: 'high', label: 'high', note: 'Thinks more before acting', color: '#d49a1c' },
  { v: 'xhigh', label: 'xhigh', note: 'Thinks a lot', color: '#e0762f' },
  { v: 'max', label: 'max', note: 'Deepest; this session only', color: 'var(--bad)' }
]
export const effortColor = (e: string | null): string => EFFORT.find((x) => x.v === e)?.color ?? 'var(--muted)'

/** The effort as a small coloured word. */
export function EffortWord({ level }: { level: string }) {
  return (
    <span data-zen-grey className="font-medium" style={{ color: effortColor(level) }}>
      {level}
    </span>
  )
}

/** Which model at which effort: for a running session (switches via /model, /effort) or for a new one. */
export function ModelMenu({
  model,
  modelName,
  effort,
  onModel,
  onEffort,
  bordered,
  chip,
  quiet,
  onClosed,
  auto,
  onAuto
}: {
  /** Model id (claude-opus-5-5) or alias (opus). */
  model: string | null
  modelName?: string | null
  effort: string | null
  onModel: (alias: string) => void
  onEffort: (level: string) => void
  /** As a field in a form rather than a toolbar button. */
  bordered?: boolean
  /** As a chip in a row (new session): fills its slot and opens below. */
  chip?: boolean
  /** As a quiet word in the line under the chat box. */
  quiet?: boolean
  /** Where focus goes when the menu closes (the form's text field), in place of the trigger. */
  onClosed?: () => void
  /** New session only: "Auto" is picked (shared/model-choice.mts), and picking it. Never for a running session. */
  auto?: boolean
  onAuto?: () => void
}) {
  const [open, setOpen] = useState(false)
  // What was just picked shows at once; Claude Code confirms it a moment later.
  const [pickedModel, setPickedModel] = useState<string | null>(null)
  const [pickedEffort, setPickedEffort] = useState<string | null>(null)
  useEffect(() => setPickedModel(null), [model])
  useEffect(() => setPickedEffort(null), [effort])
  const alias = auto ? null : (pickedModel ?? MODELS.find((m) => model?.includes(m.alias))?.alias ?? null)
  const name = auto
    ? 'Auto'
    : pickedModel != null
      ? MODELS.find((m) => m.alias === pickedModel)!.name
      : (modelName ?? (model ? (model.startsWith('claude-') ? modelLabel(model) : (MODELS.find((m) => m.alias === model)?.name ?? model)) : 'Model'))
  const cur = auto ? null : (pickedEffort ?? effort)
  const note = EFFORT.find((e) => e.v === cur)?.note
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className={[
          'flex items-center gap-1.5 whitespace-nowrap transition-colors outline-none',
          quiet
            ? 'h-6 min-w-0 shrink rounded-md px-1.5 text-[11.5px] text-fg-3 hover:bg-surface-2 hover:text-fg-2 data-[state=open]:bg-surface-2 data-[state=open]:text-fg-2'
            : 'rounded-lg px-2 text-[12px] font-medium text-fg-2 hover:bg-surface hover:text-fg data-[state=open]:bg-surface data-[state=open]:text-fg',
          chip ? 'h-8 w-full min-w-0 border border-line bg-surface-2/60 px-2.5' : bordered ? 'h-9 shrink-0 border border-line bg-surface-2/60 px-3' : quiet ? '' : 'h-7 shrink-0'
        ].join(' ')}
      >
        {auto && <Sparkles size={12} className="shrink-0 text-brand" />}
        <span className={chip || quiet ? 'truncate' : ''}>{name}</span>
        {cur && (
          <>
            <span className="text-fg-3">·</span>
            <EffortWord level={cur} />
          </>
        )}
        <ChevronDown size={12} className={['text-fg-3', chip ? 'ml-auto shrink-0' : ''].join(' ')} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side={chip ? 'bottom' : 'top'}
          align={quiet ? 'start' : 'end'}
          sideOffset={chip ? 6 : 8}
          onCloseAutoFocus={(e) => {
            if (!onClosed) return
            e.preventDefault()
            onClosed()
          }}
          className={[panel, 'w-[310px] p-1.5'].join(' ')}
        >
          <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-fg-3">Model</div>
          {onAuto && (
            <button
              data-model-auto
              onClick={() => {
                onAuto()
                setOpen(false)
              }}
              className={['flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-2', auto ? 'bg-surface-2/70' : ''].join(' ')}
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                  <Sparkles size={12} className="text-brand" /> Auto
                </span>
                <span className="block text-[11.5px] text-fg-3">Model and effort picked from the task</span>
              </span>
              {auto && <Check size={14} className="text-fg-2" />}
            </button>
          )}
          {MODELS.map((m) => {
            const on = alias === m.alias
            return (
              <button
                key={m.alias}
                onClick={() => {
                  setPickedModel(m.alias)
                  onModel(m.alias)
                  setOpen(false)
                }}
                className={[
                  'flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-2',
                  on ? 'bg-surface-2/70' : ''
                ].join(' ')}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-fg">{m.name}</span>
                </span>
                {on && <Check size={14} className="text-fg-2" />}
              </button>
            )
          })}
          <div className="mx-1 mt-1.5 border-t border-line px-1.5 pt-3 pb-1.5">
            <div className="mb-2 flex items-baseline justify-between">
              <span className="text-[11px] font-medium text-fg-3">Effort</span>
              <span className="text-[11px] text-fg-3">{auto ? 'Auto picks it with the model' : note}</span>
            </div>
            <div className={['flex rounded-lg bg-surface-2 p-0.5', auto ? 'pointer-events-none opacity-50' : ''].join(' ')}>
              {EFFORT.map((e) => {
                const on = e.v === cur
                return (
                  <button
                    key={e.v}
                    onClick={() => {
                      setPickedEffort(e.v)
                      onEffort(e.v)
                    }}
                    data-zen-grey
                    className="h-7 flex-1 rounded-md text-[12px] font-medium transition-colors"
                    style={
                      on
                        ? { background: `color-mix(in oklab, ${e.color} 18%, var(--surface))`, color: e.color, boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${e.color} 35%, transparent)` }
                        : { color: 'var(--muted)' }
                    }
                  >
                    {e.label}
                  </button>
                )
              })}
            </div>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
