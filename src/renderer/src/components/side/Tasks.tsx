// What a session has going on besides its own turn: subagents, commands left running in the background, and
// the helper sessions it started through the wusel MCP server.
import { Bot, Check, SquareTerminal, Users } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import type { Session } from '../../../../../shared/protocol'
import { groupOf, LABEL } from '@/lib/session'
import { useTranscript } from '@/lib/transcripts'
import { MiniLoader } from '../Activity'
import { modelLabel } from '../ComposerMenus'
import { StatusIcon } from '../StatusIcon'
import { background } from '../../../../../shared/background.mts'
import { detail, doing } from '../WorkingLine'
import type { SideState } from '@/lib/sidepanel'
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
  onClick,
  hit
}: {
  icon: React.ReactNode
  label: string
  sub?: string | null
  live?: boolean
  /** In place of the working dots or the done tick. */
  end?: React.ReactNode
  onClick?: () => void
  /** The task a show_in_panel card opened. */
  hit?: boolean
}) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      onClick={onClick}
      data-task-hit={hit || undefined}
      className={[
        'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left',
        onClick ? 'transition-colors hover:bg-surface-2' : '',
        hit ? 'bg-surface-2 ring-1 ring-line-strong' : ''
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

export function TasksTab({ s, state, ctx }: { s: Session; state?: SideState; ctx: SideCtx }) {
  const items = useTranscript(s.id)
  const agents = useMemo(
    () => items.flatMap((it) => (it.k === 'agent' ? [it] : [])).sort((a, b) => Number(a.finished) - Number(b.finished)),
    [items]
  )
  const shells = useMemo(() => background(items).filter((b) => b.tool.tool !== 'Agent' && b.tool.tool !== 'Task'), [items])
  const helpers = Object.values(ctx.sessions).filter((x) => x.parent === s.id && !x.archived)
  const want = state?.task?.id ?? null
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.querySelector('[data-task-hit]')?.scrollIntoView({ block: 'nearest' })
  }, [state?.task?.at])
  const found = !want || agents.some((a) => a.agentId === want || a.toolUseId === want) || shells.some((b) => b.task === want || b.tool.id === want) || helpers.some((h) => h.id === want)
  const gone = !found && (
    <div data-task-gone className="mb-3 rounded-md bg-surface-2/60 px-2 py-1.5 text-[12px] text-fg-3">
      Task <span className="font-mono">{want}</span> is not running any more.
    </div>
  )
  if (!agents.length && !shells.length && !helpers.length)
    return (
      <div className="grid h-full place-items-center p-6 text-center text-[12.5px] text-fg-3">
        <div>
          {gone}
          Nothing runs in the background of this session.
        </div>
      </div>
    )
  return (
    <div ref={box} data-side-tasks className="h-full overflow-y-auto p-2">
      {gone}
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
              hit={a.agentId === want || a.toolUseId === want}
            />
          ))}
        </Group>
      )}
      {shells.length > 0 && (
        <Group title="Background commands">
          {shells.map((b) => (
            <Row
              key={b.tool.id}
              icon={<SquareTerminal size={13} />}
              label={doing(b.tool)}
              sub={sameText(doing(b.tool), detail(b.tool))}
              live
              hit={b.task === want || b.tool.id === want}
            />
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
              hit={h.id === want}
            />
          ))}
        </Group>
      )}
    </div>
  )
}
