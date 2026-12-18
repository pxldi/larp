// Where a new session goes (lib/place.mts), for the empty pane's quick start and the New session dialog: the data
// both forms offer (projects by recent activity, their groups, a few folders in no project), what they remember, and
// the quick start's chips. The dialog draws the same choices as its own menus (NewSession.tsx).
import { Check, ChevronDown, Folder, FolderGit2, FolderOpen, Layers } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Session } from '../../../../shared/protocol'
import { membership, ownProject, type Project } from '../../../../shared/projects.mts'
import { groupMembership } from '../../../../shared/groups.mts'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Hint } from '@/components/ui/tooltip'
import { useNoFolder } from '@/lib/nofolder'
import { getPref, usePref } from '@/lib/prefs'
import { getProjects, moveToGroup, setSessionProject, useProjects } from '@/lib/projects'
import { mainFolder, otherFolders, parsePlace, type Place, PLACE_KEY, rankProjects, seenFolders, settle } from '@/lib/place.mts'
import { base, home } from '@/lib/session'
import { ProjectMark } from './ProjectSections'

/** The place of the last start in this window (one Atlas ADE window, one localStorage). */
export function lastPlace(): Partial<Place> | null {
  try {
    const focus = getPref('projects.focus')
    const last = parsePlace(localStorage.getItem(focus ? `${PLACE_KEY}:${focus}` : PLACE_KEY))
    return focus && last?.project !== focus ? { project: focus } : last
  } catch {
    return null
  }
}

export function rememberPlace(p: Place): void {
  try {
    const focus = getPref('projects.focus')
    localStorage.setItem(focus ? `${PLACE_KEY}:${focus}` : PLACE_KEY, JSON.stringify(p))
  } catch {
    /* storage off */
  }
}

// The session a pane was split from (Ctrl+\, the palette's Split): its empty pane offers that session's place first.
// Not saved with the layout; after a reload the last place is the default again.
const splitFrom = new Map<string, string>()
export const noteSplit = (pane: string, session: string | null | undefined): void => void (session && splitFrom.set(pane, session))
export const splitOrigin = (pane: string): string | null => splitFrom.get(pane) ?? null

/** A started session goes into the project and group picked; the folder alone puts it in a project already. */
export function landIn(s: Pick<Session, 'id' | 'dir'> & Partial<Session>, p: Place): void {
  if (!p.project) return
  if (p.group) moveToGroup([s.id], p.project, p.group)
  else if (ownProject(s, getProjects()) !== p.project) setSessionProject(s.id, p.project)
}

export interface Places {
  /** In the order offered: most recent activity first, frozen while the form is open so nothing moves under the pointer. */
  projects: Project[]
  of: Map<string, string | null>
  groups: Map<string, string>
  /** Folders in no project for "Other folder …", newest first. */
  other: string[]
  /** Project folders (and the last start's folder) that are gone. */
  missing: Set<string>
  /** Where "No folder" runs. */
  noFolder: string | null
  /** The main folder checks came back. */
  checked: boolean
}

/** What the start forms offer, read again each time `open` turns true. */
export function usePlaces(open: boolean, sessions: readonly Session[]): Places {
  const all = useProjects()
  const focus = usePref('projects.focus')
  const projects = useMemo(() => focus ? all.filter((p) => p.id === focus) : all, [all, focus])
  const nf = useNoFolder()
  const of = useMemo(() => membership(sessions, projects), [sessions, projects])
  const groups = useMemo(() => groupMembership(sessions, projects, of), [sessions, projects, of])
  const ids = projects.map((p) => p.id).join()
  // Ranked when the form opens and when a project comes or goes, not on every session update.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const order = useMemo(() => rankProjects(projects, sessions, of).map((p) => p.id), [open, ids, sessions.length > 0])
  const ranked = useMemo(() => order.map((id) => projects.find((p) => p.id === id)).filter((p): p is Project => !!p), [order, projects])
  const [found, setFound] = useState<{ other: { dir: string }[]; missing: Set<string> } | null>(null)
  // The projects' folders and the last start's folder: the ones a form may pick without asking.
  const folders = [...projects.flatMap((p) => p.folders), ...(open ? [lastPlace()?.dir ?? ''] : [])].filter(Boolean)
  useEffect(() => {
    if (!open) return
    let alive = true
    void window.larp.otherFolders(seenFolders(sessions), folders).then(
      (r) => alive && setFound({ other: r.other, missing: new Set(r.missing) }),
      () => alive && setFound({ other: [], missing: new Set() })
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, folders.join('\n')])
  const noFolder = nf?.path ?? null
  return {
    projects: ranked,
    of,
    groups,
    other: useMemo(() => focus ? [] : otherFolders(found?.other ?? [], projects, noFolder), [found, projects, noFolder, focus]),
    missing: found?.missing ?? EMPTY,
    noFolder,
    checked: !!found
  }
}
const EMPTY = new Set<string>()

const chip = (on: boolean): string =>
  [
    'flex max-w-full min-w-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] transition-colors',
    on ? 'border-brand/60 bg-brand-soft text-fg' : 'border-line text-fg-3 hover:text-fg-2'
  ].join(' ')
const sub =
  'flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] text-fg-3 transition-colors outline-none hover:bg-surface-2 hover:text-fg-2 focus-visible:text-fg data-[state=open]:bg-surface-2 data-[state=open]:text-fg-2'

/**
 * The quick start's place: a chip per project (the first few), "No folder", a folder picked outside the projects,
 * and "Other folder …" with the rest. Below, for a picked project with several folders or with groups, its folder and
 * its group.
 */
export function PlaceChips({ place, pick, data, max }: { place: Place; pick: (p: Place) => void; data: Places; max: number }) {
  const shown = data.projects.slice(0, max)
  const picked = place.project ? data.projects.find((p) => p.id === place.project) : undefined
  // A project picked from the menu shows as a chip too.
  if (picked && !shown.includes(picked)) shown.push(picked)
  const rest = data.projects.filter((p) => !shown.includes(p))
  const loose = !place.project && place.dir ? place.dir : null
  const others = data.other.filter((d) => d !== loose)
  const choose = (): void => void window.larp.pickDir().then((d) => d && pick(settle({ dir: d }, data.projects) ?? { project: null, group: null, dir: d }))
  const toProject = (p: Project): Place => ({ project: p.id, group: null, dir: mainFolder(p, data.missing) })
  const folders = picked ? picked.folders.filter((f) => !data.missing.has(f)) : []
  const groups = picked?.groups ?? []
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap gap-1" data-place-chips>
        {shown.map((p) => (
          <Hint key={p.id} label={p.name} cut>
            <button data-place-project={p.id} onClick={() => pick(toProject(p))} className={chip(place.project === p.id)}>
              <ProjectMark color={p.color} size={7} />
              <span className="truncate">{p.name}</span>
            </button>
          </Hint>
        ))}
        <Hint label={data.noFolder ? `Runs in ${home(data.noFolder)}` : 'Runs in your projects folder'}>
          <button data-no-folder onClick={() => pick({ project: null, group: null, dir: null })} className={chip(!place.project && !place.dir)}>
            <span className="truncate">No folder</span>
          </button>
        </Hint>
        {loose && (
          <Hint label={home(loose)}>
            <button data-place-dir={loose} className={chip(true)}>
              <span className="truncate">{base(loose)}</span>
            </button>
          </Hint>
        )}
        {rest.length || others.length ? (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger data-place-other className="flex max-w-full min-w-0 items-center gap-1 rounded-full border border-dashed border-line px-2 py-0.5 text-[11.5px] text-fg-3 transition-colors outline-none hover:border-line-strong hover:text-fg-2 data-[state=open]:border-line-strong data-[state=open]:text-fg-2">
              <span className="truncate">Other folder …</span>
              <ChevronDown size={11} className="shrink-0" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-[300px] max-w-[calc(100vw-24px)]">
              {rest.length > 0 && (
                <>
                  {rest.map((p) => (
                    <DropdownMenuItem key={p.id} onSelect={() => pick(toProject(p))}>
                      <span className="grid size-4 place-items-center">
                        <ProjectMark color={p.color} />
                      </span>
                      <span className="shrink-0">{p.name}</span>
                      <span className="min-w-0 flex-1 truncate text-right font-mono text-[11px] text-fg-3">{p.folders[0] ? home(p.folders[0]) : ''}</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                </>
              )}
              {others.length > 0 && (
                <>
                  <DropdownMenuLabel className="text-[11px] font-normal text-fg-3">Recent, in no project</DropdownMenuLabel>
                  {others.map((d) => (
                    <DropdownMenuItem key={d} data-place-other-dir={d} onSelect={() => pick({ project: null, group: null, dir: d })}>
                      <FolderGit2 />
                      <span className="shrink-0">{base(d)}</span>
                      <span className="min-w-0 flex-1 truncate text-right font-mono text-[11px] text-fg-3">{home(d)}</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem onSelect={choose}>
                <FolderOpen /> Choose folder …
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <button
            onClick={choose}
            className="flex max-w-full min-w-0 items-center gap-1 rounded-full border border-dashed border-line px-2 py-0.5 text-[11.5px] text-fg-3 transition-colors hover:border-line-strong hover:text-fg-2"
          >
            <FolderOpen size={11} className="shrink-0" /> <span className="truncate">Choose folder …</span>
          </button>
        )}
      </div>
      {picked && (folders.length > 1 || groups.length > 0) && (
        <div className="-ml-1.5 flex min-w-0 flex-wrap items-center" data-place-sub>
          {folders.length > 1 && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger aria-label="Folder" data-place-folder className={sub}>
                <FolderGit2 size={12} className="shrink-0" />
                <span className="truncate">{place.dir ? base(place.dir) : 'No folder'}</span>
                <ChevronDown size={11} className="shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-[280px] max-w-[calc(100vw-24px)]">
                {folders.map((f) => (
                  <DropdownMenuItem key={f} onSelect={() => pick({ ...place, dir: f })}>
                    <FolderGit2 />
                    <span className="shrink-0">{base(f)}</span>
                    <span className="min-w-0 flex-1 truncate text-right font-mono text-[11px] text-fg-3">{home(f)}</span>
                    {f === place.dir && <Check className="shrink-0" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {groups.length > 0 && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger aria-label="Group" data-place-group className={sub}>
                <Layers size={12} className="shrink-0" />
                <span className={['truncate', place.group ? 'text-fg-2' : ''].join(' ')}>
                  {groups.find((g) => g.id === place.group)?.name ?? 'No group'}
                </span>
                <ChevronDown size={11} className="shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-[220px] max-w-[calc(100vw-24px)]">
                <DropdownMenuItem onSelect={() => pick({ ...place, group: null })}>
                  <Folder /> No group
                  {!place.group && <Check className="ml-auto" />}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {groups.map((g) => (
                  <DropdownMenuItem key={g.id} onSelect={() => pick({ ...place, group: g.id })}>
                    <Layers />
                    <span className="min-w-0 truncate">{g.name}</span>
                    {g.id === place.group && <Check className="ml-auto shrink-0" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
    </div>
  )
}
