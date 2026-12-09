// What a session has going on besides its own turn: subagents, commands left running in the background, and
// the helper sessions it started through the wusel MCP server.
import { Bot, Check, SquareTerminal, Users } from 'lucide-react'
import { useMemo } from 'react'
import type { Session } from '../../../../../shared/protocol'
import { groupOf, LABEL } from '@/lib/session'
import { useTranscript } from '@/lib/transcripts'
import { MiniLoader } from '../Activity'
import { modelLabel } from '../ComposerMenus'
import { StatusIcon } from '../StatusIcon'
import { background } from '../../../../../shared/background.mts'
import { detail, doing } from '../WorkingLine'
import type { SideCtx } from './SidePanel'

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-4">
      <h3 className="mb-1 px-2 text-[10.5px] font-semibold tracking-[0.04em] text-fg-3 uppercase">{title}</h3>
      {children}
    </section>
  )
}

function Row({
  icon,
  label,
  sub,
  live,
  end,
  onClick
}: {
  icon: React.ReactNode
  label: string
  sub?: string | null
  live?: boolean
  /** In place of the working dots or the done tick. */
  end?: React.ReactNode
  onClick?: () => void
}) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      onClick={onClick}
      className={[
        'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left',
        onClick ? 'transition-colors hover:bg-surface-2' : ''
      ].join(' ')}
    >
      <span className="mt-0.5 shrink-0 text-fg-3">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] text-fg">{label}</span>
        {sub && <span className="block truncate text-[11.5px] text-fg-3">{sub}</span>}
      </span>
      <span className="mt-0.5 shrink-0">{end ?? (live ? <MiniLoader size={12} /> : <Check size={12} className="text-fg-3" />)}</span>
    </Tag>
  )
}

const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1)
/** The command's detail, unless the label already says it. */
const sameText = (label: string, sub: string | null): string | null => (sub && label.includes(sub) ? null : sub)

export function TasksTab({ s, ctx }: { s: Session; ctx: SideCtx }) {
  const items = useTranscript(s.id)
  const agents = useMemo(
    () => items.flatMap((it) => (it.k === 'agent' ? [it] : [])).sort((a, b) => Number(a.finished) - Number(b.finished)),
    [items]
  )
  const shells = useMemo(() => background(items).filter((b) => b.tool.tool !== 'Agent' && b.tool.tool !== 'Task'), [items])
  const helpers = Object.values(ctx.sessions).filter((x) => x.parent === s.id && !x.archived)
  if (!agents.length && !shells.length && !helpers.length)
    return (
      <div className="grid h-full place-items-center p-6 text-center text-[12.5px] text-fg-3">
        Nothing runs in the background of this session.
      </div>
    )
  return (
    <div data-side-tasks className="h-full overflow-y-auto p-2">
      {agents.length > 0 && (
        <Group title="Subagents">
          {agents.map((a) => (
            <Row
              key={a.id}
              icon={<Bot size={13} />}
              label={a.description || a.type}
              sub={
                a.finished
                  ? [a.type, a.model && modelLabel(a.model), `${a.tools} tool call${a.tools === 1 ? '' : 's'}`].filter(Boolean).join(' · ')
                  : (a.last ?? a.type)
              }
              live={!a.finished}
            />
          ))}
        </Group>
      )}
      {shells.length > 0 && (
        <Group title="Background commands">
          {shells.map((b) => (
            <Row key={b.tool.id} icon={<SquareTerminal size={13} />} label={doing(b.tool)} sub={sameText(doing(b.tool), detail(b.tool))} live />
          ))}
        </Group>
      )}
      {helpers.length > 0 && (
        <Group title="Helper sessions">
          {helpers.map((h) => (
            <Row
              key={h.id}
              icon={<Users size={13} />}
              label={h.name}
              sub={cap(LABEL[groupOf(h)])}
              end={<StatusIcon group={groupOf(h)} size={11} />}
              onClick={() => ctx.show(h.id)}
            />
          ))}
        </Group>
      )}
    </div>
  )
}
