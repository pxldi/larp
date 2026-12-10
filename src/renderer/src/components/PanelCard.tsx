// A card in the chat that opens something in the side panel: an icon for its kind, a title, a subtitle (where
// it is), and a one-line note on why to look. PanelCard is the look alone, for any card that opens the panel;
// PanelCallCard is the card of an agent's show_in_panel call.
import { Activity, FileDiff, FileText, Globe, PanelRightOpen } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Hint } from '@/components/ui/tooltip'
import { openPanel } from '@/lib/panel'
import type { CallData } from '../../../../shared/chat.mts'
import { panelCard } from '../../../../shared/panel.mts'

const ICONS: Record<string, LucideIcon> = { file: FileText, changes: FileDiff, url: Globe, task: Activity }
/** The side panel tab each kind opens, for the tooltip. */
const TABS: Record<string, string> = { file: 'Files', changes: 'Changes', url: 'the browser', task: 'Background tasks' }

export interface PanelCardProps {
  /** What it opens: file, changes, url, task, or a kind of the caller's own (give `icon` and `tab` then). */
  kind: string
  title: string
  /** Where it is: path and lines, the range, the host, the task's name. */
  subtitle?: string | null
  /** For the tooltip: the subtitle whole, or the id behind a name. */
  detail?: string | null
  /** The subtitle is a path, range or address (monospace); false for a name. */
  mono?: boolean
  note?: string | null
  open: () => void
  icon?: LucideIcon
  /** The tab it opens, for the tooltip ("Open in Changes"). */
  tab?: string
}

export function PanelCard({ kind, title, subtitle, detail, mono = true, note, open, icon, tab }: PanelCardProps) {
  const Icon = icon ?? ICONS[kind] ?? PanelRightOpen
  const where = tab ?? TABS[kind]
  return (
    <Hint
      label={
        <span className="block max-w-80">
          {(detail ?? subtitle) && <span className="block font-mono break-all opacity-80">{detail ?? subtitle}</span>}
          {where ? `Open in ${where}` : 'Open in the side panel'}
        </span>
      }
      delay={400}
    >
      <button
        data-panel-card={kind}
        onClick={open}
        data-zen-card
        className="group flex w-full max-w-[560px] items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2 text-left transition-colors hover:border-line-strong hover:bg-surface-2/50 focus-visible:border-[var(--ring)] focus-visible:outline-none"
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg-2">
          <Icon size={14} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="max-w-[60%] shrink-0 truncate text-[12.5px] font-medium text-fg">{title}</span>
            {subtitle && <span className={['min-w-0 truncate text-fg-3', mono ? 'font-mono text-[11px]' : 'text-[11.5px]'].join(' ')}>{subtitle}</span>}
          </span>
          {note && <span className="mt-px block truncate text-[12px] text-fg-2">{note}</span>}
        </span>
        <PanelRightOpen size={13} className="shrink-0 text-fg-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </button>
    </Hint>
  )
}

/** The card of a show_in_panel call; `fallback` (the plain call row) when the tool refused it. */
export function PanelCallCard({ session, call, fallback }: { session: string; call: CallData; fallback: React.ReactNode }) {
  const c = panelCard(call)
  if (!c) return <>{fallback}</>
  return (
    <PanelCard
      kind={c.kind}
      title={c.title}
      subtitle={c.subtitle}
      detail={c.detail}
      mono={c.kind !== 'task'}
      note={c.note}
      open={() => openPanel(session, c.target, c.own)}
    />
  )
}
