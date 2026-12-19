// Shared types and pure helpers for Claude Code sessions running over @anthropic-ai/claude-agent-sdk.
import type { Choice, Prompt } from './screen.mts'

export interface ClaudePromptCall {
  description: string | null
  command: string
  agent: string | null
}

export type ClaudeSdkMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk' | 'auto'

const UI_MODES: Record<ClaudeSdkMode, string> = {
  default: 'manual',
  acceptEdits: 'accept edits',
  bypassPermissions: 'bypass permissions',
  plan: 'plan',
  dontAsk: 'dont ask',
  auto: 'auto'
}

const SDK_MODES: Record<string, ClaudeSdkMode> = {
  manual: 'default',
  default: 'default',
  'accept edits': 'acceptEdits',
  acceptEdits: 'acceptEdits',
  'bypass permissions': 'bypassPermissions',
  bypassPermissions: 'bypassPermissions',
  plan: 'plan',
  'dont ask': 'dontAsk',
  dontAsk: 'dontAsk',
  auto: 'auto'
}

/** Claude Code's SDK permission mode as the label shown in ModeMenu. */
export function uiModeOf(mode: string | null | undefined): string {
  if (!mode) return 'manual'
  return UI_MODES[mode as ClaudeSdkMode] ?? mode
}

/** A ModeMenu label or SDK mode name as the PermissionMode expected by the SDK. */
export function sdkModeOf(mode: string | null | undefined): ClaudeSdkMode | null {
  if (!mode) return null
  return SDK_MODES[mode] ?? null
}

export interface ClaudePromptChoice {
  label: string
  desc?: string | null
  n?: string | null
  checked?: boolean | null
  other?: boolean
  submit?: boolean
}

export interface ClaudePrompt {
  id: string
  kind: 'permission' | 'question' | 'plan'
  tool: string
  title: string | null
  body: string[]
  question: string | null
  reason?: string | null
  from?: string | null
  call?: ClaudePromptCall | null
  choices: ClaudePromptChoice[]
  multi: boolean
  step?: { index: number; total: number; header?: string }
}

export type ClaudePromptAnswer =
  | { kind: 'pick'; index: number; text?: string }
  | { kind: 'toggle'; index: number }
  | { kind: 'submit'; text?: string }
  | { kind: 'cancel' }

export interface AskQuestionItem {
  question: string
  header?: string
  options: { label: string; description?: string; preview?: string }[]
  multiSelect?: boolean
}

/** Parse AskUserQuestion tool input safely into normalized question items. */
export function parseAskQuestions(input: Record<string, unknown>): AskQuestionItem[] {
  const raw = input.questions
  if (!Array.isArray(raw)) return []
  const out: AskQuestionItem[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const q = item as Record<string, unknown>
    if (typeof q.question !== 'string' || !q.question.trim()) continue
    const options = Array.isArray(q.options)
      ? q.options
          .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object' && typeof (o as Record<string, unknown>).label === 'string')
          .map((o) => ({
            label: String(o.label),
            ...(typeof o.description === 'string' ? { description: o.description } : {}),
            ...(typeof o.preview === 'string' ? { preview: o.preview } : {})
          }))
      : []
    out.push({
      question: q.question.trim(),
      ...(typeof q.header === 'string' && q.header.trim() ? { header: q.header.trim() } : {}),
      options,
      multiSelect: q.multiSelect === true
    })
  }
  return out
}

function summarizeToolInput(tool: string, input: Record<string, unknown>): { title: string; body: string[]; call: ClaudePromptCall | null } {
  if (tool === 'Bash') {
    const command = typeof input.command === 'string' ? input.command : ''
    const desc = typeof input.description === 'string' ? input.description : null
    const body = [desc, command].filter((x): x is string => !!x)
    return { title: 'Bash command', body, call: command ? { description: desc, command, agent: null } : null }
  }
  if (tool === 'Edit' || tool === 'Write' || tool === 'Read' || tool === 'NotebookEdit') {
    const file = typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : ''
    return {
      title: `${tool} file`,
      body: file ? [file] : [],
      call: null
    }
  }
  if (tool === 'WebFetch') {
    const url = typeof input.url === 'string' ? input.url : ''
    return { title: 'WebFetch', body: url ? [url] : [], call: null }
  }
  if (tool === 'WebSearch') {
    const q = typeof input.query === 'string' ? input.query : ''
    return { title: 'WebSearch', body: q ? [q] : [], call: null }
  }
  const preview = Object.keys(input).length ? JSON.stringify(input, null, 2).split('\n').slice(0, 12) : []
  return { title: tool, body: preview, call: null }
}

/** Build a ClaudePrompt for a standard tool permission check. */
export function buildPermissionPrompt(
  id: string,
  tool: string,
  input: Record<string, unknown>,
  meta: { title?: string; displayName?: string; description?: string; decisionReason?: string; blockedPath?: string; hasSuggestions?: boolean; from?: string | null }
): ClaudePrompt {
  const { title, body, call } = summarizeToolInput(tool, input)
  const lines = [...body]
  if (meta.blockedPath && !lines.includes(meta.blockedPath)) lines.push(meta.blockedPath)
  if (meta.description && !lines.includes(meta.description)) lines.push(meta.description)
  const choices: ClaudePromptChoice[] = [{ label: 'Yes', n: '1' }]
  if (meta.hasSuggestions) choices.push({ label: 'Yes, allow for this session', n: '2' })
  choices.push({ label: 'No', n: String(choices.length + 1) })
  choices.push({ label: 'Type feedback to tell Claude what to do instead', other: true })
  return {
    id,
    kind: 'permission',
    tool,
    title: meta.displayName || title,
    body: lines,
    question: meta.title || 'Do you want to proceed?',
    reason: meta.decisionReason ?? null,
    from: meta.from ?? null,
    call,
    choices,
    multi: false
  }
}

/** Build a ClaudePrompt for ExitPlanMode approval. */
export function buildPlanPrompt(id: string, input: Record<string, unknown>): ClaudePrompt {
  const body: string[] = []
  if (typeof input.plan === 'string' && input.plan.trim()) body.push(...input.plan.trim().split('\n'))
  else if (Array.isArray(input.allowedPrompts) && input.allowedPrompts.length) {
    for (const entry of input.allowedPrompts) {
      if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).prompt === 'string') {
        body.push(`• ${String((entry as Record<string, unknown>).prompt)}`)
      }
    }
  }
  return {
    id,
    kind: 'plan',
    tool: 'ExitPlanMode',
    title: 'Plan approval',
    body,
    question: 'Ready to start implementing this plan?',
    reason: null,
    from: null,
    call: null,
    choices: [
      { label: 'Yes, auto-accept edits', n: '1' },
      { label: 'Yes, manually approve edits', n: '2' },
      { label: 'No, keep planning', other: true }
    ],
    multi: false
  }
}

/** Build a ClaudePrompt for one step of AskUserQuestion. */
export function buildQuestionPrompt(
  id: string,
  questions: AskQuestionItem[],
  index: number,
  selected: Set<number>
): ClaudePrompt {
  const q = questions[index]
  const multi = q.multiSelect === true
  const choices: ClaudePromptChoice[] = q.options.map((opt, i) => ({
    label: opt.label,
    desc: opt.description ?? null,
    n: multi ? null : String(i + 1),
    checked: multi ? selected.has(i) : null
  }))
  choices.push({ label: 'Type something else', other: true, checked: multi ? false : null })
  if (multi) choices.push({ label: 'Submit', submit: true })
  const title = q.header
    ? questions.length > 1
      ? `Ask · ${q.header} (${index + 1}/${questions.length})`
      : `Ask · ${q.header}`
    : questions.length > 1
      ? `Question (${index + 1}/${questions.length})`
      : 'Question'
  return {
    id,
    kind: 'question',
    tool: 'AskUserQuestion',
    title,
    body: [],
    question: q.question,
    reason: null,
    from: null,
    call: null,
    choices,
    multi,
    step: { index, total: questions.length, ...(q.header ? { header: q.header } : {}) }
  }
}

/** Adapt a ClaudePrompt into the Prompt shape rendered by PromptCard. */
export function claudePromptToScreen(p: ClaudePrompt | null | undefined): Prompt | null {
  if (!p) return null
  const choices: Choice[] = p.choices.map((c, i) => ({
    i,
    label: c.label,
    n: c.n ?? null,
    desc: c.desc ?? null,
    checked: c.checked ?? null,
    other: !!c.other,
    submit: !!c.submit
  }))
  return {
    title: p.title,
    body: p.body,
    question: p.question,
    choices,
    cursor: 0,
    multi: p.multi,
    kind: p.kind,
    reason: p.reason ?? null,
    from: p.from ?? null
  }
}

/** Adapt a ClaudePrompt into the compact Session.ask summary used by Sidebar, Inbox and notifications. */
export function claudePromptToAsk(p: ClaudePrompt): {
  title: string | null
  question: string | null
  detail: string | null
  from?: string | null
  call?: ClaudePromptCall | null
  kind: 'permission' | 'question' | 'plan'
  options?: string[] | null
  multi?: boolean
  choices: Choice[]
  body: string[]
} {
  const detail = p.call?.command ?? p.body.find((line) => line.trim())?.trim() ?? p.reason ?? null
  return {
    title: p.title,
    question: p.question,
    detail: detail ? detail.slice(0, 160) : null,
    ...(p.from ? { from: p.from } : {}),
    ...(p.call ? { call: p.call } : {}),
    kind: p.kind,
    options: p.kind === 'question' ? p.choices.filter((c) => !c.submit && !c.other).map((c) => c.label) : null,
    multi: p.multi,
    // A phone draws its card from these and answers by the choice's index (Sessions.respondPrompt).
    choices: claudePromptToScreen(p)!.choices,
    body: p.body
  }
}
