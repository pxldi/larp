// Step 4: the boards. schnipsel logs in through the browser (a personal token still works), Jira takes site,
// email and API token. Both test the connection, then the board to show is picked and added at once. The
// settings' Boards section uses the same forms (AddBoards).
import { ArrowRight, Check, KanbanSquare, SquareKanban } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { JiraProbe, SchnipselProbe, TrackerInfo } from '../../../../shared/board'
import { cn } from '@/lib/utils'
import { Badge, Btn, errText, ErrorText, Field, Foot, Head, type Nav, Pick, Row, useLook } from './parts'

export type Kind = 'schnipsel' | 'jira'

const reveal = {
  initial: { opacity: 0, height: 0 },
  animate: { opacity: 1, height: 'auto' },
  exit: { opacity: 0, height: 0 },
  transition: { duration: 0.26, ease: [0.2, 0.7, 0.3, 1] }
} as const

export function BoardsStep({ nav }: { nav: Nav }) {
  const [have, setHave] = useState<TrackerInfo[]>([])
  useEffect(() => {
    void window.board.trackers().then((l) => setHave(l.trackers))
    return window.board.onTrackers((l) => setHave(l.trackers))
  }, [])
  return (
    <>
      <Head title="Your boards">
        wusel shows your tickets next to the sessions. Pick where they are: schnipsel, Jira or both.
      </Head>
      {have.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          <span className="text-[11.5px] text-fg-3">On the board:</span>
          {have.map((t) => (
            <span key={t.id} className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 text-[11.5px] text-fg-2">
              <Check size={11} className="text-[var(--ok)]" />
              {t.name}
            </span>
          ))}
        </div>
      )}
      <AddBoards className="max-h-[330px]" />
      <Foot nav={nav} />
    </>
  )
}

/** The two kinds of board to pick from, and the form of each one picked. */
export function AddBoards({ className, start = [] }: { className?: string; start?: Kind[] }) {
  const [kinds, setKinds] = useState<Kind[]>(start)
  const toggle = (k: Kind): void => setKinds((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]))
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <Choice on={kinds.includes('schnipsel')} onClick={() => toggle('schnipsel')} icon={<SquareKanban size={16} />} title="schnipsel" text="Log in with the browser" />
        <Choice on={kinds.includes('jira')} onClick={() => toggle('jira')} icon={<KanbanSquare size={16} />} title="Jira" text="Site, email and API token" />
      </div>
      <div className={cn('overflow-y-auto', className)}>
        <AnimatePresence initial={false}>
          {kinds.includes('schnipsel') && (
            <motion.div key="s" {...reveal} className="overflow-hidden">
              <div className="pt-3">
                <SchnipselForm />
              </div>
            </motion.div>
          )}
          {kinds.includes('jira') && (
            <motion.div key="j" {...reveal} className="overflow-hidden">
              <div className="pt-3">
                <JiraForm />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  )
}

function Choice({ on, onClick, icon, title, text }: { on: boolean; onClick: () => void; icon: React.ReactNode; title: string; text: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        'flex items-center gap-3 rounded-xl border px-3.5 py-3 text-left outline-none transition-[border-color,background-color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-[var(--ring)]',
        on ? 'border-brand/60 bg-brand-soft' : 'border-line bg-surface hover:bg-surface-hover'
      )}
    >
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', on ? 'bg-brand text-white' : 'bg-surface-2 text-fg-2')}>{icon}</span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-fg">{title}</span>
        <span className="block truncate text-[11.5px] text-fg-3">{text}</span>
      </span>
    </button>
  )
}

/** Board pick and the tab's name, then Add. */
function AddBoard({
  boards,
  onAdd
}: {
  boards: { id: number; label: string; detail: string; name: string }[]
  onAdd: (board: number, name: string) => Promise<void>
}) {
  const look = useLook()
  const [board, setBoard] = useState<number | null>(boards[0]?.id ?? null)
  const [name, setName] = useState(boards[0]?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<string | null>(null)
  if (added)
    return (
      <div className="flex items-center gap-2 text-[12.5px] text-fg">
        <Badge tone="ok">Added</Badge> {added} is on the board.
      </div>
    )
  return (
    <div className="space-y-2.5">
      <Pick
        options={boards.map((b) => ({ value: b.id, label: b.label, detail: b.detail }))}
        value={board}
        onChange={(v) => {
          setBoard(v)
          setName(boards.find((b) => b.id === v)?.name ?? '')
        }}
      />
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Field label="Name of the tab" value={name} onChange={setName} />
        </div>
        <Btn
          kind="primary"
          disabled={busy || board == null}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await onAdd(board!, name)
              setAdded(name || 'The board')
              void look.react('cheer')
            } catch (e) {
              setError(errText(e))
              void look.react('wince')
            } finally {
              setBusy(false)
            }
          }}
        >
          Add board
        </Btn>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  )
}

function SchnipselForm() {
  const look = useLook()
  const [url, setUrl] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [found, setFound] = useState<{ probe: SchnipselProbe; login?: string; token?: string } | null>(null)
  useEffect(() => () => void window.board.schnipselCancelLogin(), [])
  const okUrl = /^https?:\/\/[^/\s]+/.test(url.trim())
  const connect = async (how: 'browser' | 'token'): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      if (how === 'browser') {
        const r = await window.board.schnipselLogin(url)
        setFound({ probe: r.probe, login: r.login })
      } else {
        setFound({ probe: await window.board.schnipselProbe(url, token ?? ''), token: token ?? '' })
      }
      void look.react('cheer')
    } catch (e) {
      const msg = errText(e)
      if (!/cancelled/.test(msg)) {
        setError(msg)
        void look.react('wince')
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <Row className="space-y-3">
      <div className="flex items-center gap-2 text-[12.5px] font-medium text-fg">
        <SquareKanban size={14} className="text-fg-3" /> schnipsel
        {found && <Badge tone="ok">Signed in as {found.probe.me}</Badge>}
      </div>
      {!found ? (
        <>
          <Field
            label="URL"
            value={url}
            onChange={setUrl}
            placeholder="https://kanban.example.com"
            type="url"
            mono
            name="schnipsel-url"
            onEnter={() => okUrl && token == null && !busy && void connect('browser')}
          />
          {token == null ? (
            <div className="flex items-center gap-2">
              {busy ? (
                <>
                  <Badge tone="busy">Waiting for the browser</Badge>
                  <Btn kind="ghost" className="h-7 px-2 text-[11.5px]" onClick={() => void window.board.schnipselCancelLogin()}>
                    Cancel
                  </Btn>
                </>
              ) : (
                <>
                  <Btn kind="primary" disabled={!okUrl} onClick={() => void connect('browser')}>
                    Log in with the browser <ArrowRight size={14} />
                  </Btn>
                  <Btn kind="ghost" className="text-[11.5px]" onClick={() => setToken('')}>
                    Use a token instead
                  </Btn>
                </>
              )}
            </div>
          ) : (
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Field
                  label="Personal token"
                  value={token}
                  onChange={setToken}
                  type="password"
                  mono
                  autoFocus
                  placeholder="sn_…"
                  hint="schnipsel → Settings → Tokens. wusel keeps it in the system keyring."
                  onEnter={() => okUrl && token.trim() && void connect('token')}
                />
              </div>
              <Btn className="mb-[38px]" disabled={busy || !okUrl || !token.trim()} onClick={() => void connect('token')}>
                {busy ? 'Testing…' : 'Test'}
              </Btn>
            </div>
          )}
        </>
      ) : !found.probe.boards.length ? (
        <ErrorText>This login sees no board. Is it a member of a project?</ErrorText>
      ) : (
        <AddBoard
          boards={found.probe.boards.map((b) => ({ id: b.id, label: `${b.project} · ${b.name}`, detail: b.projectKey, name: b.project }))}
          onAdd={async (board, name) => {
            await window.board.schnipselAdd({ url, board, name, ...(found.login ? { login: found.login } : { token: found.token }) })
          }}
        />
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </Row>
  )
}

function JiraForm() {
  const look = useLook()
  const [site, setSite] = useState('')
  const [email, setEmail] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [found, setFound] = useState<JiraProbe | null>(null)
  const can = /^https?:\/\/[^/\s]+/.test(site.trim()) && email.trim() && token.trim()
  const test = async (): Promise<void> => {
    if (!can) return
    setBusy(true)
    setError(null)
    try {
      setFound(await window.board.jiraProbe(site, email, token))
      void look.react('cheer')
    } catch (e) {
      setError(errText(e))
      void look.react('wince')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Row className="space-y-3">
      <div className="flex items-center gap-2 text-[12.5px] font-medium text-fg">
        <KanbanSquare size={14} className="text-fg-3" /> Jira
        {found && <Badge tone="ok">Signed in as {found.me}</Badge>}
      </div>
      {!found ? (
        <>
          <Field label="Site" value={site} onChange={setSite} placeholder="https://your-team.atlassian.net" type="url" mono name="jira-site" />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Email" value={email} onChange={setEmail} placeholder="you@example.com" type="email" name="jira-email" />
            <Field label="API token" value={token} onChange={setToken} type="password" mono name="jira-token" onEnter={() => void test()} />
          </div>
          <div className="flex items-center gap-2">
            <Btn kind="primary" disabled={busy || !can} onClick={() => void test()}>
              {busy ? 'Testing…' : 'Test the connection'}
            </Btn>
            <Btn kind="ghost" className="text-[11.5px]" onClick={() => window.wusel.openExternal('https://id.atlassian.com/manage-profile/security/api-tokens')}>
              Create an API token
            </Btn>
          </div>
        </>
      ) : !found.boards.length ? (
        <ErrorText>This account sees no board.</ErrorText>
      ) : (
        <AddBoard
          boards={found.boards.map((b) => ({ id: b.id, label: `${b.project} · ${b.name}`, detail: b.projectKey, name: b.project }))}
          onAdd={async (board, name) => {
            await window.board.jiraAdd({ site, email, token, board, name })
          }}
        />
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </Row>
  )
}
