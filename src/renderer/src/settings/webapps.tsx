// Settings → Web apps: the pinned web apps (Outlook, Teams and the person's own), each with its sidebar switch,
// its notification switch and the hosts its tab stays on; adding, editing and removing one's own; the badges.
import { ChevronDown, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { APP_ICONS, type AppIcon, appHosts, draftError, extraHosts, newAppId, parseHosts, type WebApp } from '../../../../shared/webapps.mts'
import { chosen, setNav, useNavOn } from '@/lib/nav.mts'
import { APP_ICON, appNavId, shortUrl } from '@/lib/webapp-nav.mts'
import { saveApps, useWebApps } from '@/lib/webapps'
import { cn } from '@/lib/utils'
import { Btn, errText, ErrorText, Field } from '../setup/parts'
import { Group, PrefSwitch, Switch } from './ui'

type Draft = { name: string; url: string; icon: AppIcon; hosts: string }

export function WebApps() {
  const apps = useWebApps()
  const [open, setOpen] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!apps) return null

  const save = async (list: WebApp[]): Promise<boolean> => {
    setError(null)
    try {
      await saveApps(list)
      return true
    } catch (e) {
      setError(errText(e))
      return false
    }
  }
  const put = (id: string, f: (a: WebApp) => WebApp): Promise<boolean> => save(apps.map((a) => (a.id === id ? f(a) : a)))

  return (
    <>
      <Group
        title="Your web apps"
        text="Each opens as a tab of its own and keeps its login across restarts. Switch one on for an entry in the sidebar; a hidden one still opens from the palette (Ctrl K)."
      >
        {apps.map((a) =>
          editing === a.id ? (
            <AppForm
              key={a.id}
              locked={a.preset}
              start={{ name: a.name, url: a.url, icon: a.icon, hosts: extraHosts(a).join(' ') }}
              onCancel={() => setEditing(null)}
              onSave={async (d) => {
                if (await put(a.id, (x) => ({ ...x, name: d.name.trim(), url: d.url.trim(), icon: d.icon, hosts: parseHosts(d.hosts) ?? [] }))) setEditing(null)
              }}
            />
          ) : (
            <AppRow
              key={a.id}
              app={a}
              open={open === a.id}
              onToggle={() => setOpen(open === a.id ? null : a.id)}
              onNotify={(v) => void put(a.id, (x) => ({ ...x, notify: v }))}
              onEdit={() => setEditing(a.id)}
              onRemove={() => {
                setNav(appNavId(a.id), false)
                void save(apps.filter((x) => x.id !== a.id))
              }}
            />
          )
        )}
        {editing === 'new' ? (
          <AppForm
            start={{ name: '', url: '', icon: 'globe', hosts: '' }}
            onCancel={() => setEditing(null)}
            onSave={async (d) => {
              const id = newAppId(d.name, apps.map((a) => a.id))
              const app: WebApp = { id, name: d.name.trim(), url: d.url.trim(), icon: d.icon, hosts: parseHosts(d.hosts) ?? [], notify: false, preset: false, group: null }
              if (await save([...apps, app])) {
                setEditing(null)
                setNav(appNavId(id), true)
              }
            }}
          />
        ) : (
          <div className="px-3.5 py-2.5">
            <Btn data-add-webapp className="h-7 px-2.5 text-[11.5px]" onClick={() => setEditing('new')}>
              <Plus size={12} /> Add a web app
            </Btn>
          </div>
        )}
      </Group>
      {error && (
        <div className="mt-2">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      <Group>
        <PrefSwitch
          k="sidebar.appBadges"
          label="Unread badges"
          text="The count an app puts in its page title, like Outlook's (3), on its sidebar entry and tab. Apps in the sidebar then load when Atlas ADE starts."
        />
      </Group>
    </>
  )
}

function AppRow({
  app,
  open,
  onToggle,
  onNotify,
  onEdit,
  onRemove
}: {
  app: WebApp
  open: boolean
  onToggle: () => void
  onNotify: (on: boolean) => void
  onEdit: () => void
  onRemove: () => void
}) {
  useNavOn()
  const Icon = APP_ICON[app.icon]
  const inSidebar = chosen(appNavId(app.id)) === true
  return (
    <div data-webapp-row={app.id}>
      <div className="flex items-center gap-3 px-3.5 py-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg-2">
          <Icon size={14} />
        </span>
        <button onClick={onToggle} aria-expanded={open} className="group/r flex min-w-0 flex-1 items-center gap-2 text-left">
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-fg">{app.name}</span>
            <span className="block truncate font-mono text-[11px] text-fg-3">{shortUrl(app.url)}</span>
          </span>
          <ChevronDown size={13} className={cn('shrink-0 text-fg-3 transition-transform group-hover/r:text-fg-2', open && 'rotate-180')} />
        </button>
        <span className="shrink-0 text-[11px] text-fg-3">Sidebar</span>
        <Switch label={`${app.name} in the sidebar`} on={inSidebar} onChange={(v) => setNav(appNavId(app.id), v)} />
      </div>
      {open && (
        <div className="space-y-2.5 border-t border-line/70 bg-surface-2/40 px-3.5 py-3 pl-[52px]">
          <div className="flex items-center gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-medium text-fg">Desktop notifications</div>
              <div className="mt-0.5 text-[11.5px] leading-relaxed text-fg-3">
                Let the page ask for them, as it would in a browser. Off: it is told no.
              </div>
            </div>
            <Switch label={`Notifications from ${app.name}`} on={app.notify} onChange={onNotify} />
          </div>
          <div>
            <div className="text-[12.5px] font-medium text-fg">Stays on</div>
            <div className="mt-0.5 text-[11.5px] leading-relaxed text-fg-3">
              Links to other hosts open in your browser{app.group === 'microsoft' ? '. Outlook and Teams share one Microsoft login.' : '.'}
            </div>
            <div className="mt-1 font-mono text-[11px] leading-relaxed break-words text-fg-2 select-text">{appHosts(app).join(', ')}</div>
          </div>
          <div className="flex gap-2 pt-0.5">
            <Btn className="h-7 px-2.5 text-[11.5px]" onClick={onEdit}>
              <Pencil size={12} /> {app.preset ? 'Other hosts' : 'Edit'}
            </Btn>
            {!app.preset && (
              <Btn kind="ghost" className="h-7 px-2.5 text-[11.5px] text-[var(--bad-text)]" onClick={onRemove}>
                <Trash2 size={12} /> Remove and sign out
              </Btn>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Name, address, icon and other hosts of one's own app; Save stays off while the draft is not valid. A preset
 * (`locked`) keeps its name, address and icon; only hosts can be added, for a company's own login page.
 */
function AppForm({ start, locked, onSave, onCancel }: { start: Draft; locked?: boolean; onSave: (d: Draft) => Promise<void>; onCancel: () => void }) {
  const [d, setD] = useState(start)
  const [busy, setBusy] = useState(false)
  const bad = draftError(d)
  const set = (p: Partial<Draft>): void => setD((x) => ({ ...x, ...p }))
  const submit = async (): Promise<void> => {
    if (bad || busy) return
    setBusy(true)
    await onSave(d)
    setBusy(false)
  }
  return (
    <div data-webapp-form className="space-y-3 px-3.5 py-3.5">
      <div className="grid grid-cols-[1fr_1.6fr] gap-3">
        <Field label="Name" value={d.name} onChange={(name) => set({ name })} placeholder="Calendar" autoFocus={!locked} disabled={locked} onEnter={submit} />
        <Field label="Address" value={d.url} onChange={(url) => set({ url })} placeholder="https://calendar.example.com" type="url" mono disabled={locked} onEnter={submit} />
      </div>
      <div className={locked ? 'hidden' : ''}>
        <span className="mb-1 block text-[11.5px] font-medium text-fg-2">Icon</span>
        <div className="flex gap-1">
          {APP_ICONS.map((k) => {
            const I = APP_ICON[k]
            return (
              <button
                key={k}
                aria-label={k}
                aria-pressed={d.icon === k}
                onClick={() => set({ icon: k })}
                className={cn(
                  'grid size-8 place-items-center rounded-lg border transition-colors',
                  d.icon === k ? 'border-[var(--ring)] bg-brand-soft text-brand' : 'border-line text-fg-3 hover:bg-surface-2 hover:text-fg'
                )}
              >
                <I size={14} />
              </button>
            )
          })}
        </div>
      </div>
      <Field
        label="Other hosts (optional)"
        value={d.hosts}
        onChange={(hosts) => set({ hosts })}
        placeholder="login.example.com *.example.com"
        mono
        onEnter={submit}
        autoFocus={locked}
        hint={
          locked
            ? "Only if your company's login page is on a host of its own (a federated sign-in). Links to any other host open in your browser."
            : "Where its login goes, if not to the address's own host. Links to any other host open in your browser."
        }
      />
      <div className="flex items-center gap-2">
        <Btn kind="primary" className="h-7 px-3 text-[11.5px]" disabled={!!bad || busy} onClick={() => void submit()}>
          Save
        </Btn>
        <Btn kind="ghost" className="h-7 px-2.5 text-[11.5px]" onClick={onCancel}>
          Cancel
        </Btn>
        {bad && (d.name || d.url || d.hosts) && <span className="text-[11.5px] text-fg-3">{bad}</span>}
      </div>
    </div>
  )
}
