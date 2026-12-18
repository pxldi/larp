// Settings › Projects, the upper half: the sidebar's projects (shared/projects.mts) with their name, colour,
// order and folders. Changes show at once and go to the daemon (lib/projects.ts).
import { ChevronDown, ChevronUp, FolderPlus, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { setPref, usePref } from '@/lib/prefs'
import type { TrackerInfo } from '../../../../shared/board'
import { COLORS, type Project, suggestProjects } from '../../../../shared/projects.mts'
import { ProjectMark } from '@/components/ProjectSections'
import { Reveal } from '@/components/Reveal'
import { COLOR_NAME } from '@/lib/projectcolors.mts'
import { addProject, getSessions, moveProject, patchProject, removeProject, useProjects } from '@/lib/projects'
import { home } from '@/lib/session'
import { cn } from '@/lib/utils'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Btn } from '../setup/parts'

export function ProjectList() {
  const projects = useProjects()
  const [boards, setBoards] = useState<TrackerInfo[]>([])
  useEffect(() => {
    let alive = true
    void window.board.trackers().then((list) => { if (alive) setBoards(list.trackers) }, () => {})
    const off = window.board.onTrackers((list) => setBoards(list.trackers))
    return () => { alive = false; off() }
  }, [])
  const [fresh, setFresh] = useState<string | null>(null)
  const add = async (): Promise<void> => {
    const p = await addProject({ name: 'New project' })
    if (p) setFresh(p.id)
  }
  // One project per repo the sessions run in that no project has yet (none while a session's repo is unknown).
  const have = new Set(projects.flatMap((p) => p.folders))
  const ideas = suggestProjects(getSessions()).filter((p) => !p.folders.some((f) => have.has(f)))
  const byRepo = async (): Promise<void> => {
    for (const p of ideas) await addProject(p)
  }
  return (
    <div className="space-y-1.5">
      {projects.map((p, i) => (
        <ProjectCard key={p.id} p={p} boards={boards} first={i === 0} last={i === projects.length - 1} editName={fresh === p.id} />
      ))}
      {!projects.length && (
        <div className="rounded-xl border border-dashed border-line-strong px-3.5 py-3 text-[12px] leading-relaxed text-fg-3">
          No projects yet. The sidebar lists every session in one list until there is one.
        </div>
      )}
      <div className="flex items-center gap-1 pt-0.5">
        <Btn kind="ghost" className="h-7 px-2 text-[11.5px]" onClick={() => void add()}>
          <Plus size={13} /> Add a project
        </Btn>
        <Btn kind="ghost" className="h-7 px-2 text-[11.5px]" disabled={!ideas.length} onClick={() => void byRepo()}>
          <FolderPlus size={13} /> One per repo of my sessions
        </Btn>
      </div>
    </div>
  )
}

function ProjectCard({ p, boards, first, last, editName }: { p: Project; boards: TrackerInfo[]; first: boolean; last: boolean; editName: boolean }) {
  const links = usePref('projects.boards')
  const [name, setName] = useState(p.name)
  const [asking, setAsking] = useState(false)
  const save = (): void => {
    const n = name.trim()
    if (n && n !== p.name) patchProject(p.id, { name: n })
    else setName(p.name)
  }
  const addFolder = async (): Promise<void> => {
    const dir = await window.larp.pickDir()
    if (dir && !p.folders.includes(dir)) patchProject(p.id, { folders: [...p.folders, dir] })
  }
  const icon = 'grid size-6 shrink-0 place-items-center rounded-md text-fg-3 transition-colors outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:pointer-events-none disabled:opacity-35'
  return (
    <div data-project-card={p.id} className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
      <div className="flex items-center gap-2">
        <ProjectMark color={p.color} size={10} />
        <input
          autoFocus={editName}
          value={name}
          aria-label="Project name"
          onFocus={(e) => editName && e.currentTarget.select()}
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-[13px] font-medium text-fg outline-none hover:border-line focus:border-[var(--ring)]"
        />
        <button className={icon} disabled={first} onClick={() => moveProject(p.id, -1)} aria-label={`Move ${p.name} up`}>
          <ChevronUp size={14} />
        </button>
        <button className={icon} disabled={last} onClick={() => moveProject(p.id, 1)} aria-label={`Move ${p.name} down`}>
          <ChevronDown size={14} />
        </button>
        <button className={icon} onClick={() => setAsking((a) => !a)} aria-label={`Delete ${p.name}`}>
          <Trash2 size={13} />
        </button>
      </div>
      <Reveal show={asking}>
        <div className="mt-2 flex items-center gap-2 rounded-lg bg-surface-2 px-2.5 py-2 text-[12px] text-fg-2">
          <span className="min-w-0 flex-1">Delete {p.name}? Its sessions stay and go to the project their folders belong to, or to Other.</span>
          <Btn kind="ghost" className="h-7 px-2 text-[11.5px]" onClick={() => setAsking(false)}>
            Cancel
          </Btn>
          <Btn kind="danger" className="h-7 px-2.5 text-[11.5px]" onClick={() => removeProject(p.id)}>
            Delete
          </Btn>
        </div>
      </Reveal>
      {boards.length > 0 && (
        <div className="mt-1 flex items-center gap-3 pl-5 text-xs text-fg-3">
          Board
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button aria-label={`Board for ${p.name}`} className="flex h-7 max-w-64 items-center gap-2 rounded-md border border-line px-2 text-fg-2 hover:bg-surface-2">
                <span className="truncate">{boards.find((b) => b.id === links?.[p.id])?.name ?? 'None'}</span>
                <ChevronDown size={12} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup value={links?.[p.id] ?? ''} onValueChange={(id) => setPref('projects.boards', { ...links, [p.id]: id })}>
                <DropdownMenuRadioItem value="">None</DropdownMenuRadioItem>
                {boards.map((b) => <DropdownMenuRadioItem key={b.id} value={b.id}>{b.name}</DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      <div role="radiogroup" aria-label="Colour" className="mt-1.5 flex items-center gap-1 pl-[18px]">
        {COLORS.map((c) => (
          <button
            key={c}
            role="radio"
            aria-checked={c === p.color}
            aria-label={COLOR_NAME[c]}
            onClick={() => patchProject(p.id, { color: c })}
            className={cn(
              'grid size-6 place-items-center rounded-md outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-[var(--ring)]',
              c === p.color && 'bg-surface-2 ring-1 ring-line-strong'
            )}
          >
            <ProjectMark color={c} size={10} keep />
          </button>
        ))}
      </div>
      <div className="mt-1.5 space-y-0.5 pl-[18px]">
        {p.folders.map((f) => (
          <div key={f} className="group/f flex h-7 items-center gap-2 rounded-md pl-1.5 hover:bg-surface-2/60">
            <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-fg-2">{home(f)}</span>
            <button
              onClick={() => patchProject(p.id, { folders: p.folders.filter((x) => x !== f) })}
              aria-label={`Remove ${f}`}
              className="grid size-6 shrink-0 place-items-center rounded-md text-fg-3 opacity-0 transition-[opacity,color] outline-none group-hover/f:opacity-100 hover:text-fg focus-visible:opacity-100"
            >
              <X size={12} />
            </button>
          </div>
        ))}
        {!p.folders.length && <div className="py-1 pl-1.5 text-[11.5px] text-fg-3">No folder: only sessions moved here by hand are in it.</div>}
        <Btn kind="ghost" className="-ml-1 h-7 px-2 text-[11.5px]" onClick={() => void addFolder()}>
          <FolderPlus size={13} /> Add a folder…
        </Btn>
      </div>
    </div>
  )
}
