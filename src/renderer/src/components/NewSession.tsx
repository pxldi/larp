// The New session dialog: the prompt first, then one row of chips (folder, agent, kind, account, model) that
// keep their places, then the session's name and an optional ticket. Every part has a fixed size, so the dialog
// does not move while choices change or data arrives; a choice that does not apply is disabled with a reason.
import { Hint } from '@/components/ui/tooltip'
import { sendKey, usePref } from '@/lib/prefs'
import { Check, ChevronDown, Folder, FolderGit2, FolderOpen, GitBranch, ImagePlus, Network, Play, SquareTerminal, Ticket, UserRound, X } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { Session, StartRequest } from '../../../../shared/protocol'
import { PictureStrip, pastedFiles, sendWhenReady, usePictureFiles } from './Pictures'
import { type Account, startDefaults } from '../../../../shared/accounts.mts'
import type { DaemonConfig } from '../../../../shared/protocol'
import type { Folder as FolderEntry, NoFolder } from '../../../../shared/setup'
import { base, branchFor, home } from '@/lib/session'
import { ModelMenu } from './ComposerMenus'
import { AgyModelMenu, Unsupported, useAgents } from './AgentBits'
import { AGENT_NAMES, type AgentKind } from '../../../../shared/agent-kind.mts'
import { useBoards } from '../board/store'
import { KEY } from '../../../../shared/keys.mts'
import { DEFAULT_MAX, type Delegation, HARD_MAX } from '../../../../shared/orchestrator.mts'
import { LAST_KEY, agentFrom, agyModelFrom, autoName, autoPrompt, foldersFrom, groupFolders, lastOf, modelFrom, parseLast, startRequest, type Form } from '@/lib/newsession.mts'

/**
 * The picked option's background in a row of options. It slides to the new one (a shared layoutId per row, made
 * unique per dialog with useId, since the dialog and a draft tab can be open at once). Reduced motion: it jumps.
 */
function SegPill({ id }: { id: string }) {
  return (
    <motion.span
      layoutId={id}
      transition={{ type: 'spring', stiffness: 560, damping: 40 }}
      className="absolute inset-0 rounded-md bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.12)]"
    />
  )
}

const panel = 'ad-pop z-50 origin-(--radix-popover-content-transform-origin) outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95'
const chipClass =
  'flex h-8 w-full min-w-0 items-center gap-1.5 rounded-lg border border-line bg-surface-2/60 px-2.5 text-[12px] font-medium whitespace-nowrap text-fg-2 transition-colors outline-none hover:bg-surface hover:text-fg focus-visible:border-[var(--ring)] data-[state=open]:bg-surface data-[state=open]:text-fg'
const readLast = () => {
  try {
    return parseLast(localStorage.getItem(LAST_KEY))
  } catch {
    return {}
  }
}

export function NewSession({
  open,
  onOpenChange,
  onStart,
  ticketTitle,
  prefix,
  ticket: forTicket = null,
  folder = null,
  draft = null
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  /** The session, or null when it did not start (the user was told). */
  onStart: (req: StartRequest) => Promise<Session | null>
  ticketTitle: (key: string) => string | null
  /** The project prefix most tickets have ("PROJ-"), typed in already when a ticket is linked. */
  prefix: string
  /** Opened from a ticket's session button: the ticket comes linked and its folder preselected. Otherwise "No folder" is. */
  ticket?: { key: string; epic: string | null } | null
  /** Opened from a project's "+": its first folder comes preselected. */
  folder?: string | null
  /** Opened from a session's proposal (propose_session): its brief and title come filled in (its folder as `folder`). */
  draft?: { prompt: string; name: string } | null
}) {
  const boards = useBoards()
  const agents = useAgents(open)
  const send = usePref('composer.send')
  const text = useRef<HTMLTextAreaElement>(null)
  const refocus = (): void => text.current?.focus()
  const [prompt, setPrompt] = useState('')
  /** A name typed by hand; null follows the ticket key or the prompt. */
  const [name, setName] = useState<string | null>(null)
  const [ticket, setTicket] = useState('')
  const [own, setOwn] = useState(true)
  const [agent, setAgent] = useState<AgentKind>('claude')
  const [agyModel, setAgyModel] = useState<string | null>(null)
  const [model, setModel] = useState('opus')
  const [effort, setEffort] = useState('medium')
  /** The daemon config: the defaults Settings edits, per account and for Antigravity. */
  const [cfg, setCfg] = useState<DaemonConfig | null>(null)
  /** Model or effort picked by hand in this dialog: switching the account then keeps them. */
  const [modelByHand, setModelByHand] = useState(false)
  const [agyByHand, setAgyByHand] = useState(false)
  const [folders, setFolders] = useState<FolderEntry[]>([])
  /** The folder picked; null: "No folder", the session runs in `noFolder.path`. */
  const [dir, setDir] = useState<string | null>(null)
  const [noFolder, setNoFolder] = useState<NoFolder | null>(null)
  /** A folder picked by hand or suggested for a ticket goes on top of the list if the scan did not find it. */
  const offer = (d: string): void => setFolders((r) => (r.some((f) => f.dir === d) ? r : [{ dir: d, repo: null }, ...r]))
  const [busy, setBusy] = useState(false)
  const [orchestrator, setOrchestrator] = useState(false)
  const pills = useId()
  const [maxHelpers, setMaxHelpers] = useState(DEFAULT_MAX)
  const [delegation, setDelegation] = useState<Delegation | null>(null)
  const pictures = usePictureFiles()
  const addFiles = async (files: File[]): Promise<void> => {
    const plain = await pictures.add(files)
    if (plain.length) setPrompt((t) => `${t}${t && !t.endsWith(' ') ? ' ' : ''}${plain.join(' ')} `)
  }
  const [accounts, setAccounts] = useState<Account[]>([])
  /** The account picked by hand; null follows the suggestion for the folder and ticket. */
  const [picked, setPicked] = useState<string | null>(null)
  const [suggested, setSuggested] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    const last = readLast()
    setPrompt(draft?.prompt ?? '')
    setName(draft?.name ?? null)
    setTicket(forTicket?.key ?? '')
    setOwn(true)
    pictures.clear()
    setPicked(null)
    setBusy(false)
    setAgent(last.agent ?? 'claude')
    setModelByHand(false)
    setAgyByHand(false)
    setOrchestrator(!!last.orchestrator)
    setMaxHelpers(last.maxHelpers ?? DEFAULT_MAX)
    setDelegation(last.delegation ?? null)
    // "No folder" unless a project's or a ticket's folder comes in (below) or one is picked.
    setDir(folder)
    if (folder) offer(folder)
    void window.larp.folders().then((r) => {
      const f = foldersFrom(readLast(), r)
      // A ticket's folder may have come in first; it stays in the list.
      setFolders((prev) => [...prev.filter((x) => !f.some((y) => y.dir === x.dir)), ...f])
    })
    void window.larp.noFolder().then(setNoFolder)
    void window.larp.config().then(setCfg)
  }, [open])

  // An agent that is no longer installed falls back to Claude Code.
  useEffect(() => {
    if (!open || !agents.length) return
    setAgent((a) => agentFrom({ agent: a }, agents.filter((x) => x.installed).map((x) => x.kind)))
  }, [open, agents])

  const raw = ticket.trim().toUpperCase()
  const key = KEY.test(raw) ? raw : ''
  const title = key ? ticketTitle(key) : null
  // A linked ticket: the repo it was last started in, else one named after it, else its epic's or its project's.
  // None known: the folder stays as it is ("No folder" unless one was picked).
  useEffect(() => {
    if (!open || !key) return
    let alive = true
    void window.board
      .claudeDirs(boards.boardFor(key)?.tracker.id ?? '', key, forTicket?.key === key ? forTicket.epic : null)
      .then((d) => {
        if (!alive || !d.suggested) return
        offer(d.suggested)
        setDir(d.suggested)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [open, key])
  // The account a start here gets by default: the one last used in this repo (or for this project's tickets).
  const where = dir ?? noFolder?.path ?? null
  useEffect(() => {
    if (!open) return
    let alive = true
    void window.larp
      .accounts(where, key || null)
      .then((c) => {
        if (!alive) return
        setAccounts(c.accounts)
        setSuggested(c.suggested)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [open, where, key])

  const claude = agent === 'claude'
  const account = picked ?? suggested
  const defaults = cfg ? startDefaults(cfg, account) : null
  // The account's default model and effort, or the last ones picked for it, until a model is picked by hand here.
  useEffect(() => {
    if (!open || !defaults || modelByHand) return
    const m = modelFrom(readLast(), defaults, account)
    setModel(m.model)
    setEffort(m.effort)
  }, [open, defaults?.model, defaults?.effort, account, modelByHand])
  useEffect(() => {
    if (!open || !cfg || agyByHand) return
    setAgyModel(agyModelFrom(readLast(), cfg.agyModel))
  }, [open, cfg, agyByHand])
  const shownName = name ?? autoName(prompt, key)
  const form = (nf: string): Form => ({
    dir,
    noFolder: nf,
    prompt,
    images: pictures.files,
    key,
    title,
    name,
    worktree: own,
    agent,
    model,
    effort,
    agyModel,
    account,
    orchestrator,
    maxHelpers,
    delegation
  })
  const submit = async (): Promise<void> => {
    if (!where || busy) return
    setBusy(true)
    const f = form(noFolder?.path ?? where)
    const { req, send } = startRequest(f)
    const s = await onStart(req)
    if (s) {
      try {
        localStorage.setItem(LAST_KEY, JSON.stringify(lastOf(f, defaults ?? { model: f.model, effort: f.effort }, cfg?.agyModel ?? null)))
      } catch {
        /* storage off */
      }
      if (send) void sendWhenReady(s, send.text, send.images)
      // The folder this ticket's project starts in next time (the ticket's session button preselects it).
      // "No folder" is no folder of the project's, so it is not remembered.
      if (req.key && f.dir) void window.board.claudeUsed(req.key, forTicket?.key === req.key ? forTicket.epic : null, f.dir).catch(() => {})
    }
    setBusy(false)
  }

  const installed = (k: AgentKind): boolean => agents.find((a) => a.kind === k)?.installed ?? k === 'claude'
  const accountName = accounts.find((a) => a.id === account)?.name ?? accounts[0]?.name ?? 'Default'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-new-session
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          refocus()
        }}
        className="flex h-[408px] w-[760px] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden rounded-2xl border-line-strong bg-surface p-0 shadow-[var(--shadow-lift)] sm:max-w-[min(760px,calc(100%-2rem))]"
      >
        <div className="shrink-0 px-5 pt-4 pb-3">
          <DialogTitle className="text-[15px] font-semibold tracking-[-0.01em]">New session</DialogTitle>
          <DialogDescription className="mt-0.5 text-[12.5px] text-fg-3">
            Keeps running in the daemon, even with this window closed.
          </DialogDescription>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2.5 px-5">
          <div
            className="flex h-[188px] shrink-0 flex-col rounded-xl border border-line bg-surface-2/40 transition-colors focus-within:border-[var(--ring)]"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) e.preventDefault()
            }}
            onDrop={(e) => {
              if (!e.dataTransfer.files.length) return
              e.preventDefault()
              void addFiles([...e.dataTransfer.files])
            }}
          >
            <textarea
              ref={text}
              aria-label="First prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onPaste={(e) => {
                const files = pastedFiles(e)
                if (!files.length) return
                e.preventDefault()
                void addFiles(files)
              }}
              onKeyDown={(e) => {
                // Settings → Sessions → Send with: Enter, or Ctrl+Enter (then Enter is a new line).
                if (e.nativeEvent.isComposing || !sendKey(e)) return
                e.preventDefault()
                void submit()
              }}
              placeholder={
                autoPrompt(agent, key)
                  ? `Runs ${autoPrompt(agent, key)}. Anything typed here goes along with it.`
                  : 'What should it do? Leave empty for a blank session.'
              }
              className="min-h-0 w-full flex-1 resize-none bg-transparent px-3.5 pt-3 pb-1 text-[13.5px] leading-[1.5] text-fg outline-none placeholder:text-fg-3"
            />
            <div className="flex h-[56px] shrink-0 items-center overflow-x-auto overflow-y-hidden px-3 [&_img]:max-h-10! [&>div]:flex-nowrap!">
              {pictures.files.length ? (
                <PictureStrip files={pictures.files} onRemove={pictures.remove} className="pt-1.5" />
              ) : (
                <span className="flex items-center gap-1.5 text-[11.5px] text-fg-3">
                  <ImagePlus size={13} /> Paste or drop pictures to send them with it
                </span>
              )}
            </div>
          </div>

          <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_128px_160px_116px_144px] gap-1.5">
            <Menu
              label="Folder"
              icon={dir ? <FolderGit2 size={13} className="shrink-0 text-fg-3" /> : <Folder size={13} className="shrink-0 text-fg-3" />}
              value={dir ? base(dir) : 'No folder'}
              onClosed={refocus}
              width={360}
            >
              {(close) => (
                <div data-folder-menu className="p-1.5">
                  <Item on={dir === null} onClick={() => (setDir(null), close())}>
                    <Folder size={14} className={dir === null ? 'text-brand' : 'text-fg-3'} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">No folder</span>
                      <span data-no-folder-path className="block truncate font-mono text-[11px] text-fg-3">
                        {noFolder ? `Runs in ${home(noFolder.path)}` : 'Runs in your projects folder'}
                      </span>
                    </span>
                  </Item>
                  <div className="mx-1 my-1 border-t border-line" />
                  <div className="max-h-[224px] overflow-y-auto">
                    {groupFolders(folders).map(({ dir: r, depth }) => (
                      <Item key={r} on={r === dir} onClick={() => (setDir(r), close())}>
                        {depth ? (
                          <GitBranch size={13} data-worktree className={['ml-4', r === dir ? 'text-brand' : 'text-fg-3'].join(' ')} />
                        ) : (
                          <FolderGit2 size={14} className={r === dir ? 'text-brand' : 'text-fg-3'} />
                        )}
                        <span className="shrink-0 font-medium">{base(r)}</span>
                        <span className="min-w-0 flex-1 truncate text-right font-mono text-[11px] text-fg-3">{home(r)}</span>
                      </Item>
                    ))}
                  </div>
                  <div className="mx-1 my-1 border-t border-line" />
                  <Item
                    onClick={() => {
                      close()
                      void window.larp.pickDir().then((d) => d && (offer(d), setDir(d)))
                    }}
                  >
                    <FolderOpen size={14} className="text-fg-3" />
                    <span className="text-fg-2">Choose folder …</span>
                  </Item>
                </div>
              )}
            </Menu>

            <Menu
              label="Agent"
              value={AGENT_NAMES[agent]}
              onClosed={refocus}
              width={320}
            >
              {(close) => (
                <div className="p-1.5">
                  {(['claude', 'agy'] as const).map((k) => (
                    <Item
                      key={k}
                      on={k === agent}
                      disabled={!installed(k)}
                      onClick={() => (setAgent(k), close())}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{AGENT_NAMES[k]}</span>
                        <span className="block text-[11.5px] text-fg-3">
                          {!installed(k) ? 'Not installed' : k === 'claude' ? 'Every LARP feature' : 'Model fixed at start, own login'}
                        </span>
                      </span>
                    </Item>
                  ))}
                  <div className="mx-1 mt-1.5 border-t border-line px-1.5 pt-2.5 pb-1 [&_li]:text-[11.5px] [&_li]:text-fg-3">
                    <Unsupported agent="agy" />
                  </div>
                </div>
              )}
            </Menu>

            <Menu
              label="Kind"
              icon={orchestrator && claude ? <Network size={13} className="shrink-0 text-brand" /> : <SquareTerminal size={13} className="shrink-0 text-fg-3" />}
              value={claude && orchestrator ? `Orchestrator · ${maxHelpers}` : 'Session'}
              disabled={claude ? null : `Only ${AGENT_NAMES.claude} runs an orchestrator`}
              onClosed={refocus}
              width={300}
            >
              {(close) => (
                <div className="p-1.5">
                  {([
                    [false, 'Session', SquareTerminal, `One ${AGENT_NAMES.claude} session`],
                    [true, 'Orchestrator', Network, 'Plans the work, starts helper sessions and checks what they report']
                  ] as const).map(([on, l, Icon, note]) => (
                    <Item key={l} on={orchestrator === on} onClick={() => (setOrchestrator(on), on || close())}>
                      <Icon size={14} className={orchestrator === on ? 'text-brand' : 'text-fg-3'} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{l}</span>
                        <span className="block text-[11.5px] text-fg-3">{note}</span>
                      </span>
                    </Item>
                  ))}
                  <div className={['mx-1 mt-1.5 border-t border-line px-1.5 pt-2.5 pb-1', orchestrator ? '' : 'opacity-50'].join(' ')}>
                    <div className="mb-1.5 flex items-baseline justify-between">
                      <span className="text-[11px] font-medium text-fg-3">Helpers at once</span>
                      <span className="text-[11px] text-fg-3">more wait in its queue</span>
                    </div>
                    <div role="radiogroup" aria-label="Helpers at once" className="flex rounded-lg bg-surface-2 p-0.5">
                      {Array.from({ length: HARD_MAX }, (_, i) => i + 1).map((n) => (
                        <button
                          key={n}
                          type="button"
                          role="radio"
                          aria-checked={maxHelpers === n}
                          disabled={!orchestrator}
                          onClick={() => setMaxHelpers(n)}
                          className={[
                            'relative h-7 flex-1 rounded-md text-[12px] font-medium tabular-nums transition-colors',
                            maxHelpers === n ? 'text-fg' : 'text-fg-3 hover:text-fg-2'
                          ].join(' ')}
                        >
                          {maxHelpers === n && <SegPill id={`${pills}-helpers`} />}
                          <span className="relative z-[1]">{n}</span>
                        </button>
                      ))}
                    </div>
                    <div className="mt-2.5 mb-1.5 flex items-baseline justify-between">
                      <span className="text-[11px] font-medium text-fg-3">Hands off to</span>
                      <span className="text-[11px] text-fg-3">{delegation ? '' : 'as in Settings'}</span>
                    </div>
                    <div role="radiogroup" aria-label="Hands off to" data-delegation className="flex rounded-lg bg-surface-2 p-0.5">
                      {([
                        [null, 'Default'],
                        ['helpers+subagents', 'Both'],
                        ['subagents-only', 'Subagents'],
                        ['helpers-only', 'Helpers']
                      ] as const).map(([v, l]) => (
                        <button
                          key={l}
                          type="button"
                          role="radio"
                          aria-checked={delegation === v}
                          disabled={!orchestrator}
                          onClick={() => setDelegation(v)}
                          className={[
                            'relative h-7 flex-1 rounded-md text-[12px] font-medium transition-colors',
                            delegation === v ? 'text-fg' : 'text-fg-3 hover:text-fg-2'
                          ].join(' ')}
                        >
                          {delegation === v && <SegPill id={`${pills}-delegation`} />}
                          <span className="relative z-[1]">{l}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </Menu>

            <Menu
              label="Account"
              icon={<UserRound size={13} className="shrink-0 text-fg-3" />}
              value={claude ? accountName : 'Own login'}
              disabled={
                !claude ? `${AGENT_NAMES.agy} runs on its own login` : accounts.length < 2 ? `Only one ${AGENT_NAMES.claude} account is set up` : null
              }
              onClosed={refocus}
              width={280}
            >
              {(close) => (
                <div className="p-1.5">
                  {accounts.map((a) => (
                    <Item key={a.id} on={a.id === account} onClick={() => (setPicked(a.id), close())}>
                      <UserRound size={14} className={a.id === account ? 'text-brand' : 'text-fg-3'} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{a.name}</span>
                        <span className="block truncate font-mono text-[11px] text-fg-3">{a.configDir}</span>
                      </span>
                    </Item>
                  ))}
                </div>
              )}
            </Menu>

              <div className="min-w-0">
                {claude ? (
                  <ModelMenu
                    model={model}
                    effort={effort}
                    onModel={(m) => (setModel(m), setModelByHand(true))}
                    onEffort={(e) => (setEffort(e), setModelByHand(true))}
                    chip
                    onClosed={refocus}
                  />
                ) : (
                  <AgyModelMenu
                    models={agents.find((a) => a.kind === 'agy')?.models ?? []}
                    model={agyModel}
                    onModel={(m) => (setAgyModel(m), setAgyByHand(true))}
                    onClosed={refocus}
                  />
                )}
              </div>
          </div>

          <div className="flex shrink-0 gap-1.5">
            <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-surface-2/60 px-2.5 transition-colors focus-within:border-[var(--ring)]">
              <span className="shrink-0 text-[12px] font-medium text-fg-3">Name</span>
              <input
                value={shownName}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                  e.preventDefault()
                  void submit()
                }}
                placeholder={where ? `${base(where)} (from the prompt or ticket)` : 'From the prompt or ticket'}
                className="min-w-0 flex-1 bg-transparent text-[12.5px] text-fg outline-none placeholder:text-fg-3"
              />
              {name !== null && (
                  <button type="button" aria-label="Name it after the ticket or prompt again" onClick={() => setName(null)} className="shrink-0 rounded p-0.5 text-fg-3 hover:text-fg">
                    <X size={12} />
                  </button>
              )}
            </label>
            <div className="w-[200px] shrink-0">
              <TicketMenu
                ticket={ticket}
                setTicket={setTicket}
                prefix={prefix}
                linked={key}
                title={title}
                own={own}
                setOwn={setOwn}
                dir={dir}
                onClosed={refocus}
              />
            </div>
          </div>
        </div>

        <div className="flex h-[52px] shrink-0 items-center gap-2 border-t border-line px-5">
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-fg-3">
            {send === 'enter' ? (
              <>
                <Key>Enter</Key> starts · <Key>Shift</Key> <Key>Enter</Key> new line
              </>
            ) : (
              <>
                <Key>Ctrl</Key> <Key>Enter</Key> starts · <Key>Enter</Key> new line
              </>
            )}
          </span>
          <button
            onClick={() => onOpenChange(false)}
            className="h-8 rounded-lg px-3 text-[12.5px] text-fg-2 transition-colors hover:bg-surface-2"
          >
            Cancel
          </button>
          <button
            onClick={() => void submit()}
            disabled={!where || busy}
            className="flex h-8 w-[104px] items-center justify-center gap-1.5 rounded-lg bg-fg text-[12.5px] font-medium text-[var(--bg)] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <Play size={13} /> {busy ? 'Starting …' : 'Start'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Key({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-surface-2 px-1 py-px font-sans text-[10.5px] text-fg-2">{children}</kbd>
}

/** One choice in a chip's menu. */
function Item({ on, disabled, onClick, children }: { on?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={[
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-fg transition-colors hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-50',
        on ? 'bg-surface-2/70' : ''
      ].join(' ')}
    >
      {children}
      {on && <Check size={14} className="ml-auto shrink-0 text-fg-2" />}
    </button>
  )
}

/**
 * A chip that opens a menu below it. It fills its slot in the row, so a longer value truncates and nothing
 * moves; the whole value shows on hover while it is cut. `disabled` keeps it in place, greyed, with the reason as
 * its tooltip (a disabled button gets no pointer events, so it is aria-disabled instead).
 */
function Menu({
  label,
  icon,
  value,
  disabled,
  onClosed,
  width,
  children
}: {
  label: string
  icon?: ReactNode
  value: string
  disabled?: string | null
  onClosed: () => void
  width: number
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const face = (
    <>
      {icon}
      <span className="truncate">{value}</span>
      <ChevronDown size={12} className="ml-auto shrink-0 text-fg-3" />
    </>
  )
  if (disabled)
    return (
      <Hint label={disabled}>
        <button type="button" aria-label={label} aria-disabled className={[chipClass, 'cursor-default opacity-50 hover:bg-surface-2/60 hover:text-fg-2'].join(' ')}>
          {face}
        </button>
      </Hint>
    )
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Hint label={value} cut>
        <Popover.Trigger aria-label={label} className={chipClass}>
          {face}
        </Popover.Trigger>
      </Hint>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            onClosed()
          }}
          style={{ width }}
          className={panel}
        >
          {children(() => setOpen(false))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** "Link ticket": a key field with the ticket's title and its own worktree, all inside the menu. */
function TicketMenu({
  ticket,
  setTicket,
  prefix,
  linked,
  title,
  own,
  setOwn,
  dir,
  onClosed
}: {
  ticket: string
  setTicket: (t: string) => void
  prefix: string
  linked: string
  title: string | null
  own: boolean
  setOwn: (o: boolean) => void
  dir: string | null
  onClosed: () => void
}) {
  const [open, setOpen] = useState(false)
  // A worktree needs a repo: with "No folder" the session runs in the projects folder itself.
  const can = !!linked && !!dir
  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        // The project's prefix is typed in already; left as it is, it links nothing.
        if (o && !ticket) setTicket(prefix)
        if (!o && !linked) setTicket('')
      }}
    >
      <Hint label={linked ? (title ?? linked) : null}>
        <Popover.Trigger aria-label="Ticket" className={chipClass}>
          <Ticket size={13} className={['shrink-0', linked ? 'text-brand' : 'text-fg-3'].join(' ')} />
          <span className={['truncate', linked ? 'font-mono text-fg' : ''].join(' ')}>{linked || 'Link ticket'}</span>
          <ChevronDown size={12} className="ml-auto shrink-0 text-fg-3" />
        </Popover.Trigger>
      </Hint>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            onClosed()
          }}
          className={[panel, 'w-[320px] p-3'].join(' ')}
        >
          <input
            autoFocus
            onFocus={(e) => {
              const el = e.currentTarget
              requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length))
            }}
            value={ticket}
            onChange={(e) => setTicket(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), setOpen(false), onClosed())}
            placeholder="PROJ-123"
            aria-label="Ticket key"
            className="h-8 w-full rounded-lg border border-line bg-surface-2/60 px-2.5 font-mono text-[12.5px] text-fg outline-none placeholder:text-fg-3 focus:border-[var(--ring)]"
          />
          <div className="mt-2 h-[34px] text-[12px] leading-[17px] text-fg-3">
            <span className="line-clamp-2">{linked ? (title ?? 'Not on the board; the key names the session.') : 'A ticket key like PROJ-123.'}</span>
          </div>
          <label
            className={[
              'mt-1 flex items-start gap-2.5 rounded-lg border border-line px-2.5 py-2',
              can ? 'cursor-pointer' : 'pointer-events-none opacity-50'
            ].join(' ')}
          >
            <input type="checkbox" checked={own && !!dir} disabled={!can} onChange={(e) => setOwn(e.target.checked)} className="mt-[3px] accent-[var(--accent)]" />
            <span className="min-w-0">
              <span className="block text-[12.5px] text-fg">Own worktree{linked ? ` for ${linked}` : ''}</span>
              <span className="block truncate font-mono text-[11px] text-fg-3">
                {linked && dir
                  ? `${base(dir)}-${linked.toLowerCase().replace(/-/g, '')}-wt · ${branchFor(linked, title)}`
                  : linked
                    ? 'needs a repo: pick a folder first'
                    : 'next to the repo, on its own branch'}
              </span>
            </span>
          </label>
          {linked && (
            <button
              type="button"
              onClick={() => (setTicket(''), setOpen(false))}
              className="mt-2 h-7 w-full rounded-lg text-[12px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg-2"
            >
              Unlink ticket
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
