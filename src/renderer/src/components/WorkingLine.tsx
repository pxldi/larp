import { ChevronRight } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { TranscriptItem } from '../../../../shared/protocol'
import { AnimatePresence, motion } from 'motion/react'
import { ActivityLoader, kindOf, type ActivityKind } from './Activity'
import { currentTurn, endedTurn, turnStartTime } from '../../../../shared/chat.mts'
import { toolWords } from '../../../../shared/tool-phrases.mts'
import { background } from '../../../../shared/background.mts'
import { waitingAgents } from '../../../../shared/waiting.mts'
import { RunInBackground } from './RunInBackground'
import { useShown } from '@/lib/shown'
import { usePref } from '@/lib/prefs'

type Tool = Extract<TranscriptItem, { k: 'tool' }>

const base = (p: unknown): string => (typeof p === 'string' ? (p.split('/').pop() ?? p) : '')
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** What a running tool call is doing, in words. */
export function doing(t: Tool): string {
  const a = t.args
  switch (t.tool) {
    case 'Bash': {
      // Claude's own description of the command, as in the call's row; without one the command, short.
      const what = str(a.description)
      if (what) return what
      const cmd = (str(a.command) ?? '').split('\n')[0].replace(/^(cd \S+ &&\s*)+/, '')
      return cmd ? `Running ${cmd.length > 48 ? `${cmd.slice(0, 47)}…` : cmd}` : 'Running a command'
    }
    case 'BashOutput':
      return 'Checking a command'
    case 'KillShell':
      return 'Stopping a command'
    case 'Read':
      return `Reading ${base(a.file_path) || 'a file'}`
    case 'Write':
      return `Writing ${base(a.file_path) || 'a file'}`
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Editing ${base(a.file_path ?? a.notebook_path) || 'a file'}`
    case 'Grep':
    case 'Glob':
      return 'Searching the code'
    case 'WebSearch':
      return 'Searching the web'
    case 'WebFetch': {
      try {
        return `Reading ${new URL(String(a.url)).host}`
      } catch {
        return 'Reading a page'
      }
    }
    case 'Agent':
    case 'Task':
      return `Running ${str(a.subagent_type) ?? 'an agent'}`
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return 'Updating the plan'
    case 'Skill':
      return `Using ${str(a.skill) ?? 'a skill'}`
    case 'ToolSearch':
      return 'Loading tools'
  }
  if (t.tool === 'advisor') return 'Asking the advisor'
  return `Using ${toolWords(t.tool, a)}`
}

/** The detail behind the chevron: the command, file or query. */
export function detail(t: Tool): string | null {
  const a = t.args
  return str(a.command) ?? str(a.description) ?? str(a.prompt) ?? str(a.file_path) ?? str(a.pattern) ?? str(a.query) ?? str(a.url) ?? (t.summary || null)
}

const dayClock = (iso: string): string => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** A duration as the working line and the subagent cards show it: "38s", "2m 05s", "1h 03m". */
export const clock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** What the newest unfinished call of the current turn is doing, as the working line's spinner shows it. */
export function currentKind(items: TranscriptItem[]): ActivityKind {
  const done = new Set<string>()
  let tool: string | null = null
  let id: string | null = null
  const { from } = currentTurn(items)
  for (let i = items.length - 1; i >= from; i--) {
    const it = items[i]
    if (it.k === 'result') done.add(it.id)
    else if (it.k === 'tool' && it.tool !== 'AskUserQuestion' && id == null) {
      id = it.id
      tool = it.tool
    }
  }
  return kindOf(id && !done.has(id) ? tool : null)
}

/**
 * Above the chat box while Claude works: the dot-matrix pattern for the kind of work, what is happening right now ("Running a command",
 * "Editing server.ts", else Claude's own word for it), how long this turn has taken, and behind the
 * chevron the command or file itself.
 */
export function WorkingLine({
  items,
  word,
  busy,
  onStop,
  session
}: {
  items: TranscriptItem[]
  word: string | null
  busy: boolean
  onStop: () => void
  /** The session to send Ctrl+B to for "Run in background"; null where it has no such key (agy). */
  session?: string | null
}) {
  const since = useRef(Date.now())
  const [now, setNow] = useState(Date.now())
  const [open, setOpen] = useState(false)
  const shown = useShown()
  // Zen: the line comes and goes and changes its words without motion, and no clock ticks while Claude works.
  const zen = usePref('zen')
  useEffect(() => {
    if (!shown || zen) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [shown, zen])

  const tool = useMemo<Tool | null>(() => {
    const { from } = currentTurn(items)
    const done = new Set<string>()
    let tool: Tool | null = null
    for (let i = from; i < items.length; i++) {
      const it = items[i]
      if (it.k === 'result') done.add(it.id)
      else if (it.k === 'tool' && it.tool !== 'AskUserQuestion') tool = it
    }
    return tool && done.has(tool.id) ? null : tool
  }, [items])
  const bg = useMemo(() => background(items), [items])
  // Claude's turn ended and Claude Code waits for background agents to report back: no thinking, just waiting.
  const waiting = useMemo(() => (busy ? 0 : waitingAgents(items)), [busy, items])
  useEffect(() => {
    if (busy) since.current = Date.now()
  }, [busy])
  const working = busy || bg.length > 0
  // At the end of a turn the line stays a moment longer, so the dots can settle into a tick.
  const [settling, setSettling] = useState(false)
  const wasWorking = useRef(working)
  const lastClock = useRef(0)
  useEffect(() => {
    if (working) {
      wasWorking.current = true
      setSettling(false)
      return
    }
    if (!wasWorking.current) return
    wasWorking.current = false
    setSettling(true)
    const t = setTimeout(() => setSettling(false), 3000)
    return () => clearTimeout(t)
  }, [working])
  // A turn the transcript ends with stays as this line's done state: the tick next to how long it took. The
  // chat leaves that row out, and the next turn morphs the tick back into the working dots.
  const ended = useMemo(() => (working ? null : endedTurn(items)), [working, items])
  const show = working || settling || ended != null
  // The done line that comes with the history (the chat just mounted) is there at once, like the rows above it.
  const hadItems = useRef(items.length > 0)
  const quiet = zen || (!hadItems.current && !working)
  useEffect(() => {
    if (items.length) hadItems.current = true
  }, [items.length])

  // The turn started with my message or with the notification that woke Claude; if the transcript has not got it
  // yet, when the work began here.
  const fg = busy
  const t0 = !fg ? Math.min(...bg.map((b) => b.at)) : turnStartTime(items, since.current, now)
  const claudeWord = word?.match(/^([^(…]+…)/)?.[1] ?? null
  const label = !working
    ? ended
      ? `Worked for ${clock(ended.ms)}`
      : 'Done'
    : waiting > 0
    ? `Waiting for ${waiting} background agent${waiting === 1 ? '' : 's'}`
    : !fg
    ? bg.length === 1
      ? doing(bg[0].tool)
      : `${bg.length} tasks running`
    : tool
      ? doing(tool)
      : (claudeWord ?? 'Thinking')
  const more = !working ? null : !fg ? bg.map((b) => detail(b.tool) ?? doing(b.tool)).join('\n') : tool ? detail(tool) : word
  const kind = waiting ? 'agent' : working ? kindOf(fg ? (tool?.tool ?? null) : (bg[0]?.tool.tool ?? null)) : 'done'
  if (working) lastClock.current = now - t0
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          key="working"
          initial={quiet ? false : { opacity: 0, height: 0, y: 6 }}
          animate={{ opacity: 1, height: 'auto', y: 0 }}
          exit={zen ? undefined : { opacity: 0, height: 0, y: 6 }}
          transition={{ duration: 0.26, ease: [0.2, 0, 0, 1] }}
          // Its done state ("Worked for …") is a meta row like the turns above it.
          data-zen-meta={working ? undefined : ''}
          className="overflow-hidden px-1 text-[14px]"
        >
          <div className="flex items-center gap-3 pb-2">
            {/* The spinner is the one sign of work inside a session (outside it is a dot), so it is big. */}
            <ActivityLoader kind={kind} size={22} quiet={working && !fg} />
            <button
              onClick={() => more && setOpen((o) => !o)}
              className={['group flex min-w-0 items-center gap-2 text-left', more ? 'cursor-pointer' : 'cursor-default'].join(' ')}
            >
              <span className="relative grid min-w-0 overflow-hidden">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={label}
                    initial={zen ? false : { opacity: 0, y: 8, filter: 'blur(2px)' }}
                    animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                    exit={zen ? undefined : { opacity: 0, y: -8, filter: 'blur(2px)' }}
                    transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
                    className={['truncate text-fg-2 transition-colors group-hover:text-fg', working && !waiting ? 'shimmer' : ''].join(' ')}
                  >
                    {label}
                  </motion.span>
                </AnimatePresence>
              </span>
              <span className="shrink-0 text-fg-3 tabular-nums">
                {working ? (zen ? '' : clock(now - t0)) : ended ? (ended.at ? `done ${dayClock(ended.at)}` : '') : zen ? '' : clock(lastClock.current)}
              </span>
              {more && <ChevronRight size={13} className={['shrink-0 text-fg-3 transition-transform', open ? 'rotate-90' : ''].join(' ')} />}
            </button>
            {fg && bg.length > 0 && <span className="shrink-0 text-[12px] text-fg-3">+{bg.length} in the background</span>}
            {!working ? null : fg ? (
              <button onClick={onStop} className="ml-auto shrink-0 text-[12px] text-fg-3 transition-colors hover:text-fg">
                Esc to stop
              </button>
            ) : waiting ? null : (
              <span className="ml-auto shrink-0 text-[12px] text-fg-3">in the background</span>
            )}
            {fg && tool && session && <RunInBackground key={tool.id} session={session} tool={tool.tool} at={tool.at} />}
          </div>
          <AnimatePresence initial={false}>
            {open && more && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                className="overflow-hidden"
              >
                <div className="mb-1.5 ml-[34px] max-h-24 overflow-y-auto rounded-lg bg-surface-2 px-2.5 py-1.5 font-mono text-[11.5px] break-all whitespace-pre-wrap text-fg-2">
                  {more}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
