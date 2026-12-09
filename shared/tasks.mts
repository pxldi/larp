// The session's task list, rebuilt from its transcript: TaskCreate/TaskUpdate (Claude Code 2.1+), TodoWrite (older)
// or update_steps (Antigravity CLI).
import type { TranscriptItem } from './protocol.ts'

export type TaskStatus = 'pending' | 'in_progress' | 'completed'
export interface Task {
  content: string
  status: TaskStatus
  activeForm?: string
}

/** What a tab or the sidebar shows: the step being worked on, and how far the list is. */
export interface TaskStep {
  text: string | null
  done: number
  total: number
}

interface Entry extends Task {
  /** The TaskCreate call; its result names the task id. */
  call: string
  id: string | null
}

const STATUSES = new Set(['pending', 'in_progress', 'completed'])
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)

/** Fold transcript items into the list as they arrive (the same items in the same order give the same list). */
export class TaskList {
  private list: Entry[] = []
  private todos: Task[] | null = null
  /** Whichever kind wrote last is the one shown. */
  private todosLast = false
  private seen = new Set<string>()
  /** TaskCreate calls whose result has not come yet. */
  private open = new Map<string, Entry>()
  /** Updates for a task id no create has been resolved to yet. */
  private early = new Map<string, Record<string, unknown>[]>()

  add(items: TranscriptItem[]): this {
    for (const it of items) {
      if (it.k === 'tool') this.tool(it.id, it.tool, it.args)
      else if (it.k === 'result') this.result(it.id, it.ok, it.text, it.taskId)
    }
    return this
  }

  private tool(call: string, tool: string, args: Record<string, unknown>): void {
    if (tool !== 'TodoWrite' && tool !== 'TaskCreate' && tool !== 'TaskUpdate' && tool !== 'update_steps') return
    // A compacted transcript can carry the same records again.
    if (this.seen.has(call)) return
    this.seen.add(call)
    // Antigravity CLI sends its whole list each time: [{title, status: pending | in_progress | done}].
    if (tool === 'update_steps') {
      if (!Array.isArray(args.steps)) return
      this.todos = (args.steps as Record<string, unknown>[])
        .filter((t) => str(t?.title))
        .map((t) => ({ content: t.title as string, status: t.status === 'done' ? 'completed' : STATUSES.has(t.status as string) ? (t.status as TaskStatus) : 'pending' }))
      this.todosLast = true
      return
    }
    if (tool === 'TodoWrite') {
      if (!Array.isArray(args.todos)) return
      this.todos = (args.todos as Record<string, unknown>[])
        .filter((t) => str(t?.content))
        .map((t) => ({
          content: t.content as string,
          status: STATUSES.has(t.status as string) ? (t.status as TaskStatus) : 'pending',
          activeForm: str(t.activeForm)
        }))
      this.todosLast = true
      return
    }
    this.todosLast = false
    if (tool === 'TaskCreate') {
      const subject = str(args.subject)
      if (!subject) return
      // A new plan after the last one was finished starts a new list.
      if (this.list.length && this.list.every((t) => t.status === 'completed')) {
        this.list = []
        this.early.clear()
      }
      const e: Entry = { call, id: null, content: subject, status: 'pending', activeForm: str(args.activeForm) }
      this.list.push(e)
      this.open.set(call, e)
      return
    }
    const id = args.taskId == null ? undefined : String(args.taskId)
    if (!id) return
    const e = this.list.find((t) => t.id === id)
    if (e) this.update(e, args)
    else this.early.set(id, [...(this.early.get(id) ?? []), args])
  }

  private result(call: string, ok: boolean, text: string, taskId?: string): void {
    const e = this.open.get(call)
    if (!e) return
    this.open.delete(call)
    const id = taskId ?? text.match(/^Task #(\S+) created/)?.[1]
    if (!ok || !id) {
      this.list = this.list.filter((t) => t !== e)
      return
    }
    e.id = id
    for (const args of this.early.get(id) ?? []) this.update(e, args)
    this.early.delete(id)
  }

  private update(e: Entry, args: Record<string, unknown>): void {
    if (args.status === 'deleted') {
      this.list = this.list.filter((t) => t !== e)
      return
    }
    if (STATUSES.has(args.status as string)) e.status = args.status as TaskStatus
    e.content = str(args.subject) ?? e.content
    e.activeForm = str(args.activeForm) ?? e.activeForm
  }

  tasks(): Task[] | null {
    if (this.todosLast) return this.todos
    return this.list.length ? this.list.map(({ content, status, activeForm }) => ({ content, status, activeForm })) : this.todos
  }

  step(): TaskStep | null {
    return stepOf(this.tasks())
  }
}

export function stepOf(t: Task[] | null | undefined): TaskStep | null {
  if (!t?.length) return null
  const now = t.find((x) => x.status === 'in_progress')
  return { text: now ? (now.activeForm ?? now.content) : null, done: t.filter((x) => x.status === 'completed').length, total: t.length }
}

/** One line of the PostToolUse hook's payload (wusel appends them per session) as the transcript items it stands for.
 * Claude Code writes the transcript in batches, so this is the live source; the same calls from the transcript count once. */
export function hookItems(line: string): TranscriptItem[] {
  let h: { tool_name?: unknown; tool_input?: unknown; tool_response?: unknown; tool_use_id?: unknown }
  try {
    h = JSON.parse(line)
  } catch {
    return []
  }
  if (typeof h.tool_name !== 'string' || typeof h.tool_use_id !== 'string' || !h.tool_input || typeof h.tool_input !== 'object') return []
  const res = h.tool_response as { task?: { id?: unknown } } | string | undefined
  const taskId = res && typeof res === 'object' && res.task?.id != null ? String(res.task.id) : undefined
  return [
    { k: 'tool', id: h.tool_use_id, at: '', name: h.tool_name, tool: h.tool_name, summary: '', args: h.tool_input as Record<string, unknown> },
    { k: 'result', id: h.tool_use_id, at: '', ok: true, text: typeof res === 'string' ? res : '', ...(taskId ? { taskId } : {}) }
  ]
}

export const tasksOf = (items: TranscriptItem[]): Task[] | null => new TaskList().add(items).tasks()
