// The sidebar once there are projects (shared/projects.mts): a section per project in the user's order, "Other"
// for the sessions in none, and the focus chips above them. App.tsx keeps the rows (SessionRow) and the list
// without projects; this file only groups them.
// Each section is a memo that compares its rows, so a session's update renders its own section and no other.
import { AnimatePresence, motion } from 'motion/react'
import { Check, ChevronDown, ChevronRight, ChevronUp, FolderCog, FolderTree, Palette, Pencil, Plus, Trash2, X } from 'lucide-react'
import { memo, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Session } from '../../../../shared/protocol'
import { COLORS, type Project, type ProjectColor, suggestProjects } from '../../../../shared/projects.mts'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { OTHER_DROP } from '@/lib/drag'
import { setPref, usePref } from '@/lib/prefs'
import { COLOR_NAME, PROJECT_COLOR } from '@/lib/projectcolors.mts'
import { addProject, moveProject, patchProject, removeProject } from '@/lib/projects'
import { type Group, groupOf } from '@/lib/session'
import { Hint } from '@/components/ui/tooltip'
import { Later } from './Panes'
import { Reveal } from './Reveal'
import { StatusIcon } from './StatusIcon'

const RANK: Record<Group, number> = { attention: 0, waiting: 1, held: 2, working: 3, stopped: 4 }

/** A row of the sidebar's list, with what its SessionRow shows that is not in the session. */
export type Row = {
  s: Session
  depth: number
  helpers: Session[]
  open: boolean
  name: string | null
  active: boolean
  inPane: boolean
}

export type SectionFns = {
  /** The row's SessionRow; `order` is its section's order, so only that section's rows render when it changes. */
  render: (r: Row, order: string) => ReactNode
  /** The project's "+": the New session dialog with its first folder. */
  newIn: (p: Project) => void
  editFolders: (p: Project) => void
}

/** A project's mark: a small square, so it does not read as a session's round status dot. Grey in zen (styles.css). */
export function ProjectMark({ color, size = 8, keep }: { color: ProjectColor; size?: number; keep?: boolean }) {
  return (
    <span
      aria-hidden
      // keep: a colour picker shows the colours in zen too.
      data-pc-keep={keep ? '' : undefined}
      className="pc-mark inline-block shrink-0 rounded-[2.5px]"
      style={{ width: size, height: size, background: PROJECT_COLOR[color] }}
    />
  )
}

/** The most urgent state among `list`, the way a folded helper group shows it (App.tsx SessionRow). */
function urgentOf(list: Session[]): Group | null {
  let best: Group | null = null
  for (const s of list) {
    const g = groupOf(s)
    if (!best || RANK[g] < RANK[best]) best = g
  }
  return best
}

const sameRow = (a: Row, b: Row): boolean =>
  a.s === b.s &&
  a.depth === b.depth &&
  a.open === b.open &&
  a.name === b.name &&
  a.active === b.active &&
  a.inPane === b.inPane &&
  a.helpers.length === b.helpers.length &&
  a.helpers.every((x, i) => x === b.helpers[i])

export function ProjectSidebar({
  projects,
  rows,
  live,
  of,
  focus,
  rail,
  flags,
  fns
}: {
  projects: Project[]
  /** The list's rows, not archived, in the sidebar's order. */
  rows: Row[]
  /** Every session not archived, folded helpers too: the counts and the folded sections' state. */
  live: Session[]
  of: Map<string, string | null>
  /** The project shown alone, or '' for all. */
  focus: string
  rail: boolean
  /** What every row shows the same way (rail, PR marks …): a change renders every section. */
  flags: string
  fns: SectionFns
}) {
  const otherFolded = usePref('projects.otherFolded')
  const shown = focus ? projects.filter((p) => p.id === focus) : projects
  const byProject = new Map<string | null, Row[]>()
  for (const r of rows) {
    const p = of.get(r.s.id) ?? null
    const l = byProject.get(p)
    if (l) l.push(r)
    else byProject.set(p, [r])
  }
  const all = new Map<string | null, Session[]>()
  for (const s of live) {
    const p = of.get(s.id) ?? null
    const l = all.get(p)
    if (l) l.push(s)
    else all.set(p, [s])
  }
  const other = byProject.get(null) ?? []
  const section = (p: Project | null, i: number): ReactNode => {
    const mine = all.get(p?.id ?? null) ?? []
    // The rail has no folds: a session that needs me cannot hide in a folded section.
    const folded = !rail && (p ? !!p.collapsed : otherFolded)
    return (
      <ProjectSection
        key={p?.id ?? OTHER_DROP}
        p={p}
        rows={byProject.get(p?.id ?? null) ?? []}
        count={mine.length}
        urgent={folded ? urgentOf(mine) : null}
        folded={folded}
        first={i === 0}
        last={i === projects.length - 1}
        alone={!!focus}
        rail={rail}
        flags={flags}
        fns={fns}
      />
    )
  }
  return (
    <>
      {shown.map((p) => section(p, projects.indexOf(p)))}
      {/* Other: last, and only while it has sessions. */}
      {!focus && other.length > 0 && section(null, -1)}
      <FocusKeys projects={projects} focus={focus} />
    </>
  )
}

const ProjectSection = memo(
  function ProjectSection({
    p,
    rows,
    count,
    urgent,
    folded,
    first,
    last,
    alone,
    rail,
    fns
  }: {
    /** null: "Other". */
    p: Project | null
    rows: Row[]
    count: number
    /** Folded: the most urgent state in it. */
    urgent: Group | null
    folded: boolean
    first: boolean
    last: boolean
    /** Shown alone (focus): nothing to fold. */
    alone: boolean
    rail: boolean
    flags: string
    fns: SectionFns
  }) {
    const order = rows.map((r) => r.s.id).join()
    const list = <AnimatePresence initial={false}>{rows.map((r) => fns.render(r, order))}</AnimatePresence>
    if (rail)
      return (
        // The rail: no headers, the sections in their order, each with a thin bar in its colour at the edge.
        <div data-project-section={p?.id ?? OTHER_DROP} className="relative mt-1 first:mt-0">
          {p && <span aria-hidden className="pc-mark absolute top-1 bottom-1 left-[2px] w-[2px] rounded-full opacity-80" style={{ background: PROJECT_COLOR[p.color] }} />}
          {list}
        </div>
      )
    return (
      <div data-project-section={p?.id ?? OTHER_DROP} className="mt-2 first:mt-1">
        <Header p={p} count={count} urgent={urgent} folded={folded && !alone} first={first} last={last} alone={alone} fns={fns} />
        <Reveal show={!folded || alone}>{list}</Reveal>
      </div>
    )
  },
  (a, b) => {
    for (const k of Object.keys(b) as (keyof typeof b)[]) if (k !== 'rows' && a[k] !== b[k]) return false
    return a.rows.length === b.rows.length && a.rows.every((r, i) => sameRow(r, b.rows[i]))
  }
)

function Header({
  p,
  count,
  urgent,
  folded,
  first,
  last,
  alone,
  fns
}: {
  p: Project | null
  count: number
  urgent: Group | null
  folded: boolean
  first: boolean
  last: boolean
  alone: boolean
  fns: SectionFns
}) {
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const asked = useRef(false)
  if (deleting) asked.current = true
  const toggle = (): void => {
    if (alone) return
    if (p) patchProject(p.id, { collapsed: !folded })
    else setPref('projects.otherFolded', !folded)
  }
  const head = (
    <div
      data-drop-project={p?.id ?? OTHER_DROP}
      className="group/ph flex h-7 items-center gap-1 rounded-lg pr-[9px] pl-[13px] text-fg-3 transition-colors hover:bg-surface-2/60"
    >
      {renaming && p ? (
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span className="grid w-3 place-items-center">
            <ProjectMark color={p.color} />
          </span>
          <NameInput
            value={p.name}
            done={(name) => {
              setRenaming(false)
              if (name && name !== p.name) patchProject(p.id, { name })
            }}
          />
        </span>
      ) : (
        <button
          onClick={toggle}
          aria-expanded={alone ? undefined : !folded}
          className="flex h-full min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:text-fg"
        >
          <span className="grid w-3 shrink-0 place-items-center">
            {p ? <ProjectMark color={p.color} /> : <span aria-hidden className="size-2 rounded-[2.5px] border border-[var(--muted)]" />}
          </span>
          <span className="min-w-0 truncate text-[11.5px] font-medium text-fg-2">{p?.name ?? 'Other'}</span>
          <span className="shrink-0 text-[11px] text-fg-3/70 tabular-nums">{count}</span>
          {/* Folded: the most urgent session in it stands in for the section, as for a folded helper group. */}
          {urgent && urgent !== 'stopped' && <StatusIcon group={urgent} size={10} />}
        </button>
      )}
      {p && !renaming && (
        <button
          onClick={() => fns.newIn(p)}
          aria-label={`New session in ${p.name}`}
          className="grid size-5 shrink-0 place-items-center rounded-md opacity-0 transition-[opacity,background-color,color] outline-none group-hover/ph:opacity-100 hover:bg-line-strong hover:text-fg-2 focus-visible:opacity-100"
        >
          <Plus size={12} />
        </button>
      )}
      {!alone && !renaming && (
        <ChevronRight size={12} aria-hidden className={['shrink-0 transition-transform', folded ? '' : 'rotate-90'].join(' ')} />
      )}
    </div>
  )
  if (!p) return head
  return (
    <>
      <ContextMenu modal={false}>
        <ContextMenuTrigger asChild>{head}</ContextMenuTrigger>
        <ContextMenuContent>
          <Later
            render={() => (
              <>
                <ContextMenuItem onSelect={() => fns.newIn(p)}>
                  <Plus /> New session here
                </ContextMenuItem>
                <ContextMenuSeparator />
                {/* After the menu has closed, or it takes the input's focus with it. */}
                <ContextMenuItem onSelect={() => setTimeout(() => setRenaming(true), 0)}>
                  <Pencil /> Rename
                </ContextMenuItem>
                <ContextMenuSub>
                  <ContextMenuSubTrigger>
                    <Palette /> Colour
                  </ContextMenuSubTrigger>
                  <ContextMenuSubContent>
                    {COLORS.map((c) => (
                      <ContextMenuItem key={c} onSelect={() => patchProject(p.id, { color: c })}>
                        <span className="grid size-4 place-items-center">
                          <ProjectMark color={c} size={9} keep />
                        </span>
                        {COLOR_NAME[c]}
                        {c === p.color && <Check className="ml-auto" />}
                      </ContextMenuItem>
                    ))}
                  </ContextMenuSubContent>
                </ContextMenuSub>
                <ContextMenuItem onSelect={() => fns.editFolders(p)}>
                  <FolderCog /> Edit folders …
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem disabled={first} onSelect={() => moveProject(p.id, -1)}>
                  <ChevronUp /> Move up
                </ContextMenuItem>
                <ContextMenuItem disabled={last} onSelect={() => moveProject(p.id, 1)}>
                  <ChevronDown /> Move down
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem variant="destructive" onSelect={() => setTimeout(() => setDeleting(true), 0)}>
                  <Trash2 /> Delete project …
                </ContextMenuItem>
              </>
            )}
          />
        </ContextMenuContent>
      </ContextMenu>
      {/* Mounted once asked for: a closed dialog in every header would render with each section. */}
      {asked.current && <DeleteProjectDialog project={deleting ? p : null} onClose={() => setDeleting(false)} />}
    </>
  )
}

function NameInput({ value, done }: { value: string; done: (name: string | null) => void }) {
  const [v, setV] = useState(value)
  const ended = useRef(false)
  const end = (name: string | null): void => {
    if (ended.current) return
    ended.current = true
    done(name)
  }
  return (
    <input
      autoFocus
      value={v}
      aria-label="Project name"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => end(v.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') end(v.trim() || null)
        else if (e.key === 'Escape') {
          e.stopPropagation()
          end(null)
        }
      }}
      className="h-6 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-1.5 text-[11.5px] font-medium text-fg outline-none focus:border-[var(--ring)]"
    />
  )
}

/** Asks before a project goes: its sessions stay, and go back to the project their folders put them in, or Other. */
export function DeleteProjectDialog({ project, onClose }: { project: Project | null; onClose: () => void }) {
  return (
    <Dialog open={!!project} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-[420px] gap-0 rounded-2xl border-line-strong bg-surface p-0">
        <div className="space-y-2 px-5 pt-4 pb-3">
          <DialogTitle className="text-[15px] font-semibold tracking-[-0.01em]">Delete {project?.name}?</DialogTitle>
          <DialogDescription className="text-[12.5px] leading-[1.5] text-fg-2">
            Its sessions stay. They move to the project their folders belong to, or to Other. Sessions you moved into it by hand move the same way.
          </DialogDescription>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <button autoFocus onClick={onClose} className="h-8 rounded-lg px-3 text-[12.5px] text-fg-2 hover:bg-surface-2">
            Cancel
          </button>
          <button
            onClick={() => {
              if (project) removeProject(project.id)
              onClose()
            }}
            className="h-8 rounded-lg bg-[var(--bad)] px-3.5 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90"
          >
            Delete project
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Alt+1…9 shows one project alone, Alt+0 all of them (Ctrl+digit is taken by the panes, Ctrl+0 by the zoom).
 * Esc shows all again while the keyboard is in the sidebar, where no other Esc (the board's, a drag's) is meant.
 */
function FocusKeys({ projects, focus }: { projects: Project[]; focus: string }) {
  const ids = useRef<string[]>([])
  ids.current = projects.map((p) => p.id)
  const on = useRef(focus)
  on.current = focus
  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      if (document.body.classList.contains('dragging-tab')) return
      const digit = /^Digit([0-9])$/.exec(e.code)
      if (digit && e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
        const n = Number(digit[1])
        if (n > ids.current.length) return
        e.preventDefault()
        e.stopPropagation()
        setPref('projects.focus', n ? ids.current[n - 1] : '')
        return
      }
      if (e.key !== 'Escape' || !on.current || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return
      const t = document.activeElement
      if (!t?.closest('[data-sidebar]') || t.closest('input, textarea, [contenteditable]')) return
      if (document.querySelector('[role="dialog"], [role="menu"]')) return
      e.preventDefault()
      setPref('projects.focus', '')
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [])
  return null
}

/** Room the "+N" chip takes (its width and the gap before it). */
const MORE_W = 34

/**
 * Above the list: "All" and each project; one picked shows that project alone. A dot on a chip: a session there
 * needs me. The chips that do not fit go into a "+N" menu at the end; the picked one always stays in the row.
 */
export const FocusChips = memo(
  function FocusChips({ projects, focus, needs }: { projects: Project[]; focus: string; needs: Map<string, Group> }) {
    const strip = useRef<HTMLDivElement>(null)
    const ruler = useRef<HTMLDivElement>(null)
    const [width, setWidth] = useState(0)
    const [widths, setWidths] = useState<number[]>([])
    // The strip follows the sidebar's width (dragged, or the window resized).
    useEffect(() => {
      const el = strip.current
      if (!el) return
      const ro = new ResizeObserver(() => setWidth(el.clientWidth))
      ro.observe(el)
      return () => ro.disconnect()
    }, [])
    // Each chip's own width, from a hidden copy of the row; again when names, colours or dots change.
    // Zen greys the marks, so there every chip keeps its name: a square alone would not tell projects apart.
    const zen = usePref('zen')
    const key = `${focus}|${zen}|${projects.map((p) => `${p.id}:${p.name}:${p.color}:${needs.has(p.id)}`).join('|')}`
    // Before paint, so a chip that just got its name never shows past the edge for a frame.
    useLayoutEffect(() => {
      const el = ruler.current
      if (el) setWidths([...el.children].map((c) => Math.ceil((c as HTMLElement).getBoundingClientRect().width)))
    }, [key])
    const all = [{ id: '', p: null as Project | null }, ...projects.map((p) => ({ id: p.id, p }))]
    // Which fit: "All" and the picked chip always (its width counted first), then the others in order while they
    // fit, leaving room for a "+N" chip when some do not.
    const at = Math.max(0, all.findIndex((x) => x.id === focus))
    let shown = all
    if (width && widths.length === all.length) {
      const gap = 2
      const keep = new Set([0, at])
      let used = [...keep].reduce((t, i) => t + widths[i], 0) + gap * (keep.size - 1)
      const rest = all.map((_, i) => i).filter((i) => !keep.has(i))
      for (let k = 0; k < rest.length; k++) {
        const w = widths[rest[k]] + gap
        const more = k < rest.length - 1 ? MORE_W : 0
        if (used + w + more > width) break
        used += w
        keep.add(rest[k])
      }
      shown = all.filter((_, i) => keep.has(i))
    }
    const hidden = all.filter((x) => !shown.includes(x))
    const chip = (x: (typeof all)[number], measure = false): ReactNode => {
      const on = x.id === focus
      const need = x.id ? needs.get(x.id) : undefined
      const n = all.indexOf(x)
      // A project chip not picked is its square (and its dot) only; the picked one and "All" show their name.
      const named = !x.p || on || zen
      const button = (
        <button
          key={x.id || 'all'}
          aria-pressed={measure ? undefined : on}
          aria-label={named ? undefined : x.p!.name}
          aria-keyshortcuts={!measure && n <= 9 ? `Alt+${n}` : undefined}
          tabIndex={measure ? -1 : undefined}
          onClick={() => setPref('projects.focus', x.id)}
          className={[
            'relative flex h-6 min-w-0 shrink-0 items-center gap-1.5 rounded-md text-[11.5px] font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--ring)]',
            named ? 'px-2' : 'px-[7px]',
            on ? 'text-fg' : 'text-fg-3 hover:text-fg-2'
          ].join(' ')}
        >
          {on && !measure && (
            <motion.span
              layoutId="project-focus-pill"
              transition={{ type: 'spring', stiffness: 560, damping: 40 }}
              className="absolute inset-0 rounded-md bg-surface-2 shadow-[0_1px_2px_rgb(0_0_0/0.1)]"
            />
          )}
          <span className="relative flex min-w-0 items-center gap-1.5">
            {x.p && <ProjectMark color={x.p.color} size={named ? 7 : 9} />}
            {/* A long name is cut, so one project cannot push the others into the menu. */}
            {named && <span className="max-w-[96px] truncate">{x.p?.name ?? 'All'}</span>}
            {/* A session there asks me something: the chip says so while that project is not the one picked. */}
            {need && !on && <StatusIcon group={need} size={9} />}
          </span>
        </button>
      )
      // The name is not on the chip: it shows on hover.
      return named || measure ? button : (
        <Hint key={x.id} label={x.p!.name} side="bottom">
          {button}
        </Hint>
      )
    }
    // The "+N" chip has a dot when a project in it asks me something.
    const moreNeed = urgentGroup(hidden.map((x) => needs.get(x.id)).filter((g): g is Group => !!g))
    return (
      <div data-project-chips="" className="relative shrink-0 px-1.5 pt-1 pb-1.5">
        <div ref={strip} className="flex min-w-0 items-center gap-0.5">
          {shown.map((x) => chip(x))}
          {hidden.length > 0 && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  aria-label={`${hidden.length} more project${hidden.length === 1 ? '' : 's'}`}
                  className="relative flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-fg-3 tabular-nums outline-none transition-colors hover:text-fg-2 focus-visible:ring-2 focus-visible:ring-[var(--ring)] data-[state=open]:text-fg"
                >
                  +{hidden.length}
                  {moreNeed && <StatusIcon group={moreNeed} size={9} />}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[180px]">
                {hidden.map((x) => (
                  <DropdownMenuItem key={x.id || 'all'} onSelect={() => setPref('projects.focus', x.id)}>
                    <span className="grid size-4 place-items-center">{x.p && <ProjectMark color={x.p.color} />}</span>
                    <span className="min-w-0 flex-1 truncate">{x.p?.name ?? 'All'}</span>
                    {needs.get(x.id) && <StatusIcon group={needs.get(x.id)!} size={9} />}
                    {all.indexOf(x) <= 9 && <span className="ml-2 text-[11px] text-fg-3">Alt {all.indexOf(x)}</span>}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {/* The hidden copy the widths are read from. */}
        <div ref={ruler} aria-hidden inert className="pointer-events-none invisible absolute top-0 left-0 flex">
          {all.map((x) => chip(x, true))}
        </div>
      </div>
    )
  },
  (a, b) =>
    a.projects === b.projects &&
    a.focus === b.focus &&
    a.needs.size === b.needs.size &&
    [...b.needs].every(([k, v]) => a.needs.get(k) === v)
)

const urgentGroup = (l: Group[]): Group | null => l.reduce<Group | null>((best, g) => (!best || RANK[g] < RANK[best] ? g : best), null)

/**
 * Before there are projects: one quiet line offers a project per repo the sessions run in (two repos at least,
 * or there is nothing to group). Dismissed, it does not come back.
 */
export function SuggestProjects({ sessions }: { sessions: Session[] }) {
  const on = usePref('projects.suggest')
  const ideas = useMemo(() => (on ? suggestProjects(sessions) : []), [on, sessions])
  const [busy, setBusy] = useState(false)
  const show = on && ideas.length >= 2
  const make = async (): Promise<void> => {
    setBusy(true)
    let made = 0
    for (const p of ideas) if (await addProject(p)) made++
    setBusy(false)
    if (!made) return
    setPref('projects.suggest', false)
    toast(`${made} project${made === 1 ? '' : 's'} made`, { description: 'Settings › Projects renames, colours or joins them.' })
  }
  return (
    <Reveal show={show}>
      <div data-project-suggest="" className="group/sg mx-1.5 mt-1 mb-1.5 flex items-start gap-2 rounded-lg px-2 py-1.5 text-fg-3 transition-colors hover:bg-surface-2/60">
        <FolderTree size={13} className="mt-[2px] shrink-0" />
        <button disabled={busy} onClick={() => void make()} className="min-w-0 flex-1 text-left outline-none disabled:opacity-60">
          <span className="block text-[12px] font-medium text-fg-2">Group sessions into projects</span>
          <span className="block truncate text-[11px]">One per repo: {ideas.map((x) => x.name).join(', ')}</span>
        </button>
        <button
          onClick={() => setPref('projects.suggest', false)}
          aria-label="Do not suggest projects again"
          className="grid size-5 shrink-0 place-items-center rounded-md opacity-0 transition-opacity outline-none group-hover/sg:opacity-100 hover:bg-line-strong hover:text-fg-2 focus-visible:opacity-100"
        >
          <X size={12} />
        </button>
      </div>
    </Reveal>
  )
}
