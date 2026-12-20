import type { Task } from './tasks.mts'

const record = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : null

/** OMP reports applied edits in its results, independently of the input dialect. */
export type OmpEdit = { path?: string; diff?: string }

export function ompEdits(details: Record<string, unknown> | null): OmpEdit[] | undefined {
  const sources = Array.isArray(details?.perFileResults) && details.perFileResults.length ? details.perFileResults : [details]
  const edits: OmpEdit[] = []
  for (const source of sources) {
    const file = record(source)
    const path = typeof file?.path === 'string' ? file.path : undefined
    const diff = typeof file?.diff === 'string' ? file.diff : undefined
    if (path || diff) edits.push({ path, diff })
  }
  return edits.length ? edits : undefined
}

export function ompTodos(phases: unknown): Task[] | undefined {
  if (!Array.isArray(phases)) return undefined
  const tasks: Task[] = []
  for (const entry of phases) {
    const phase = record(entry)
    if (typeof phase?.name !== 'string' || !Array.isArray(phase.tasks)) return undefined
    for (const entry of phase.tasks) {
      const task = record(entry)
      const status = task?.status
      if (typeof task?.content !== 'string' || (status !== 'completed' && status !== 'in_progress' && status !== 'pending' && status !== 'abandoned'))
        return undefined
      tasks.push({ phase: phase.name, content: task.content, status })
    }
  }
  return tasks
}

export type OmpFormData = Record<string, string | number | string[]>
export type OmpDialogAnswer = string | boolean | OmpFormData | null

export function isOmpFormData(value: unknown): value is OmpFormData {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every((entry) =>
    typeof entry === 'string' || (typeof entry === 'number' && Number.isFinite(entry)) ||
    (Array.isArray(entry) && entry.every((part) => typeof part === 'string'))
  )
}

export interface OmpDialog {
  id: string
  method: 'select' | 'confirm' | 'input' | 'editor' | 'form'
  html?: string
  title: string
  message?: string
  options?: string[]
  approval?: boolean
  placeholder?: string
  prefill?: string
  secret?: boolean
}
