// The repository switch in the Changes tab's head: the session's own folder, the folders Claude Code may use
// besides it, the repositories in the project roots, or any folder. The pick is kept per session (SideState.root);
// a review keeps the folder it was made in, so its R chips open there whatever is picked.
import { Check, FolderGit2, FolderOpen } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useEffect, useState } from 'react'
import type { RepoChoice } from '../../../../../shared/files.mts'
import { Hint } from '@/components/ui/tooltip'
import { setSide } from '@/lib/sidepanel'

const GROUPS: { from: RepoChoice['from']; label: string }[] = [
  { from: 'session', label: 'This session' },
  { from: 'added', label: 'Added folders' },
  { from: 'project', label: 'Projects' }
]

const nameOf = (dir: string): string => dir.replace(/\/+$/, '').split('/').pop() || dir

export function RepoSwitch({ session, own, here }: { session: string; own: string; here: string }) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<RepoChoice[] | null>(null)
  useEffect(() => {
    if (!open) return
    let live = true
    window.files.repos(session).then(
      (l) => live && setList(l),
      () => live && setList([])
    )
    return () => void (live = false)
  }, [open, session])
  const pick = (dir: string): void => {
    setSide(session, () => ({ root: dir === own ? null : dir, range: null, step: null }))
    setOpen(false)
  }
  const other = here !== own
  const chosen = list && !list.some((c) => c.dir === here) ? here : null
  const row = (dir: string, name: string, extra: React.ReactNode, key: string) => (
    <button
      key={key}
      data-repo={dir}
      onClick={() => pick(dir)}
      className={['flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors hover:bg-surface-2', dir === here ? 'bg-surface-2 text-fg' : 'text-fg-2'].join(' ')}
    >
      <span className="w-3 shrink-0">{dir === here && <Check size={12} className="text-brand" />}</span>
      <span className="min-w-0 truncate font-medium">{name}</span>
      <span className="min-w-0 flex-1 truncate text-[11px] text-fg-3" dir="rtl">
        {dir}
      </span>
      {extra}
    </button>
  )
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      {/* Icon only for the session's own folder: the name on hover. Another repo shows its name, whole when cut. */}
      <Hint label={open ? null : other ? nameOf(here) : `Repository: ${nameOf(here)} (this session’s folder)`} cut={!!other}>
        <Popover.Trigger asChild>
          <button
            data-repo-trigger
            className={[
              'flex h-6 max-w-[140px] min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-[11px] transition-colors hover:bg-surface-2 hover:text-fg-2 data-[state=open]:bg-surface-2 data-[state=open]:text-fg',
              other ? 'text-brand' : 'text-fg-3'
            ].join(' ')}
          >
            <FolderGit2 size={12} className="shrink-0" />
            {other && <span className="truncate font-medium">{nameOf(here)}</span>}
          </button>
        </Popover.Trigger>
      </Hint>
      <Popover.Portal>
        <Popover.Content
          data-repo-picker
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 flex max-h-[min(440px,var(--radix-popover-content-available-height))] w-[340px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-line bg-surface text-fg shadow-[var(--shadow-lift)] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <div className="min-h-0 overflow-y-auto p-1">
            {!list && <div className="px-2 py-2 text-[12px] text-fg-3">Looking for repositories …</div>}
            {chosen && (
              <>
                <div className="px-2 pt-1.5 pb-1 text-[10.5px] font-medium tracking-wide text-fg-3 uppercase">Chosen</div>
                {row(chosen, nameOf(chosen), null, 'chosen')}
              </>
            )}
            {list &&
              GROUPS.map((g) => {
                const items = list.filter((c) => c.from === g.from)
                if (!items.length) return null
                return (
                  <div key={g.from}>
                    <div className="px-2 pt-1.5 pb-1 text-[10.5px] font-medium tracking-wide text-fg-3 uppercase">{g.label}</div>
                    {items.map((c) => row(c.dir, c.name, <span className="shrink-0 font-mono text-[10.5px] text-fg-3">{c.vcs}</span>, c.dir))}
                  </div>
                )
              })}
          </div>
          <div className="border-t border-line p-1">
            <button
              data-repo-choose
              onClick={() =>
                void window.files.pickRepo().then((dir) => {
                  if (dir) pick(dir)
                })
              }
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
            >
              <FolderOpen size={12} className="shrink-0 text-fg-3" />
              Choose folder …
            </button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
