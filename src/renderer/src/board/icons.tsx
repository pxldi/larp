import { Hint } from '@/components/ui/tooltip'
import { Bookmark, Bug, CornerDownRight, SquareCheck, Zap } from 'lucide-react'
import { useContext } from 'react'
import type { StatusCategory } from '../../../../shared/board'
import { IconContext } from './context'

/** Visual identity of a board column, derived from its name (falls back on the status category). */
export interface StatusLook {
  color: string
  kind: 'proposed' | 'hold' | 'planned' | 'progress' | 'review' | 'done'
}

export function statusLook(name: string, category?: StatusCategory): StatusLook {
  const n = name.toLowerCase()
  if (n.includes('propos') || n.includes('backlog')) return { kind: 'proposed', color: '#9a9ea7' }
  if (n.includes('hold') || n.includes('block')) return { kind: 'hold', color: '#e0962f' }
  if (n.includes('review')) return { kind: 'review', color: '#8b6cf0' }
  if (n.includes('progress')) return { kind: 'progress', color: 'var(--warn)' }
  if (n.includes('done') || category === 'done') return { kind: 'done', color: 'var(--ok)' }
  if (category === 'indeterminate') return { kind: 'progress', color: 'var(--warn)' }
  return { kind: 'planned', color: '#8d93a5' }
}

export function StatusIcon({ look, size = 14 }: { look: StatusLook; size?: number }) {
  const c = look.color
  const r = 5.25
  const common = { width: size, height: size, viewBox: '0 0 14 14', fill: 'none' as const, 'data-zen-grey': '' }
  switch (look.kind) {
    case 'proposed':
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r={r} stroke={c} strokeWidth="1.5" strokeDasharray="2.2 1.9" />
        </svg>
      )
    case 'hold':
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r={r} stroke={c} strokeWidth="1.5" />
          <path d="M5.6 5v4M8.4 5v4" stroke={c} strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )
    case 'planned':
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r={r} stroke={c} strokeWidth="1.5" />
        </svg>
      )
    case 'progress':
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r={r} stroke={c} strokeWidth="1.5" />
          <path d="M7 3.5A3.5 3.5 0 0 1 7 10.5Z" fill={c} />
        </svg>
      )
    case 'review':
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r={r} stroke={c} strokeWidth="1.5" />
          <path d="M7 3.5A3.5 3.5 0 1 1 3.5 7H7Z" fill={c} />
        </svg>
      )
    case 'done':
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="6" fill={c} />
          <path
            d="M4.4 7.2 6.2 9l3.4-3.8"
            stroke="var(--surface)"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
  }
}

const TYPE: Record<string, { Icon: typeof Bug; color: string }> = {
  bug: { Icon: Bug, color: '#e5484d' },
  story: { Icon: Bookmark, color: '#30a46c' },
  epic: { Icon: Zap, color: '#8e4ec6' },
  subtask: { Icon: CornerDownRight, color: '#3e8ef7' },
  'sub-task': { Icon: CornerDownRight, color: '#3e8ef7' },
  task: { Icon: SquareCheck, color: '#3e8ef7' }
}

/** Jira's own icon when we have it, else ours. */
function JiraImg({
  url,
  title,
  size,
  round
}: {
  url: string | null | undefined
  /** The tooltip; null where the name or level is written beside the icon. */
  title: string | null
  size: number
  round?: boolean
}) {
  const icons = useContext(IconContext)
  const src = url ? icons[url] : undefined
  if (!src) return null
  return (
    <Hint label={title}>
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      draggable={false}
      // A tracker's type and priority icons are chrome; a person's photo is a picture and keeps its colour.
      data-zen-grey={round ? undefined : ''}
      className={['inline-block shrink-0', round ? 'rounded-full' : 'rounded-[3px]'].join(' ')}
      style={{ width: size, height: size }}
    />
    </Hint>
  )
}

export function TypeIcon({ type, url, size = 14 }: { type: string; url?: string | null; size?: number }) {
  const icons = useContext(IconContext)
  if (url && icons[url]) return <JiraImg url={url} title={type} size={size} />
  const t = TYPE[type.toLowerCase()] ?? TYPE.task
  return (
    <Hint label={type}>
      <span data-zen-grey className="inline-flex shrink-0">
        <t.Icon size={size} color={t.color} strokeWidth={2.2} />
      </span>
    </Hint>
  )
}

const PRIO: Record<string, number> = { highest: 4, urgent: 4, high: 3, medium: 2, low: 1, lowest: 0 }

export function PriorityIcon({
  priority,
  url,
  size = 14,
  hint = true
}: {
  priority: string | null
  url?: string | null
  size?: number
  /** false where the priority is written beside the icon. */
  hint?: boolean
}) {
  const icons = useContext(IconContext)
  if (!priority) return null
  const tip = hint ? priority : null
  if (url && icons[url]) return <JiraImg url={url} title={tip} size={size} />
  const level = PRIO[priority.toLowerCase()] ?? 2
  if (level === 4)
    return (
      <Hint label={tip}>
      <span data-zen-grey className="inline-flex">
        <svg width={size} height={size} viewBox="0 0 14 14">
          <rect x="1" y="1" width="12" height="12" rx="3" fill="#f2683c" />
          <path d="M7 3.8v3.9" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="7" cy="10" r="0.95" fill="#fff" />
        </svg>
      </span>
      </Hint>
    )
  return (
    <Hint label={tip}>
    <span className="inline-flex">
      <svg width={size} height={size} viewBox="0 0 14 14">
        {[0, 1, 2].map((i) => (
          <rect
            key={i}
            x={2 + i * 3.6}
            y={9 - i * 3}
            width="2.4"
            height={3 + i * 3}
            rx="0.8"
            fill={i < level ? 'var(--text-2)' : 'var(--border-strong)'}
          />
        ))}
      </svg>
    </span>
    </Hint>
  )
}

/** Stable, pleasant hue per epic key. */
export function epicColor(key: string): string {
  let h = 0
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 360
  return `oklch(0.68 0.14 ${(h * 47) % 360})`
}

/** Jira avatar, or a coloured initial. `hint` false where the name is written beside it. */
export function UserAvatar({ name, url, size = 20, hint = true }: { name: string; url?: string | null; size?: number; hint?: boolean }) {
  const icons = useContext(IconContext)
  if (url && icons[url]) return <JiraImg url={url} title={hint ? name : null} size={size} round />
  return (
    <Hint label={hint ? name : null}>
    <span
      data-zen-grey
      className="grid shrink-0 place-items-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.48, background: epicColor(name) }}
    >
      {name.slice(0, 1)}
    </span>
    </Hint>
  )
}
