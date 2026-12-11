// Clarify before start: the classifier call that picks a tier (shared/model-choice.mts) also names what a brief
// leaves open, as up to four questions with suggested answers. New session shows them as one card before the
// session starts, a lead gets them as start_helper's result, and a board start by the manager is held as a card.
// The answers go into the brief as a short "Clarified:" block. Pure, no node: imports, so the renderer loads it.

export interface Question {
  q: string
  /** Suggested answers the card shows as chips; may be empty. */
  options: string[]
}

export const QUESTIONS_MAX = 4
export const QUESTION_MAX = 160
export const OPTIONS_MAX = 3
export const OPTION_MAX = 60
/** Research notes the classifier may name for a brief. */
export const NOTES_MAX = 2
/** Paths of a research index sent to the classifier: names only, so the call stays cheap. */
export const INDEX_MAX = 30

/** Where asking is on: New session (per start too), helpers a lead starts, and the manager's starts from the board. */
export interface AskConfig {
  newSession: boolean
  helpers: boolean
  board: boolean
}

/** A helper's lead may not know the answers, and a lead that asks the user each time would hold its crew up. */
export const ASK_DEFAULTS: AskConfig = { newSession: true, helpers: false, board: true }

export function parseAsk(raw: unknown): AskConfig {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const pick = (k: keyof AskConfig): boolean => (typeof r[k] === 'boolean' ? (r[k] as boolean) : ASK_DEFAULTS[k])
  return { newSession: pick('newSession'), helpers: pick('helpers'), board: pick('board') }
}

const clean = (v: unknown, max: number): string => {
  if (typeof v !== 'string') return ''
  const t = v.replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/** The model's questions; anything broken is left out, so a bad list never costs the tier. */
export function parseQuestions(raw: unknown): Question[] {
  if (!Array.isArray(raw)) return []
  const out: Question[] = []
  for (const x of raw) {
    if (out.length >= QUESTIONS_MAX) break
    const r = typeof x === 'string' ? { q: x } : x && typeof x === 'object' ? (x as Record<string, unknown>) : null
    const q = clean(r?.q ?? r?.question, QUESTION_MAX)
    if (!q || out.some((o) => o.q === q)) continue
    const opts = Array.isArray(r?.options) ? r.options : []
    const options = [...new Set(opts.map((o) => clean(o, OPTION_MAX)).filter(Boolean))].slice(0, OPTIONS_MAX)
    out.push({ q, options })
  }
  return out
}

/** The notes the model named, only those that were in the list it got. */
export function parseNotes(raw: unknown, allowed: readonly string[]): string[] {
  if (!Array.isArray(raw) || !allowed.length) return []
  return [...new Set(raw.filter((p): p is string => typeof p === 'string').map((p) => p.trim().replace(/^\.\//, '')))]
    .filter((p) => allowed.includes(p))
    .slice(0, NOTES_MAX)
}

/** The answered questions as the brief gets them; unanswered ones are left out, none answered gives ''. */
export function clarifiedLines(questions: readonly Question[], answers: readonly string[]): string {
  return questions
    .map((q, i) => ({ q: q.q, a: (answers[i] ?? '').replace(/\s+/g, ' ').trim() }))
    .filter((x) => x.a)
    .map((x) => `- ${x.q} ${x.a}`)
    .join('\n')
}

/** The brief with the answers under it. Text the user or lead wrote stays as it is. */
export function withClarified(prompt: string, lines: string): string {
  const l = lines.trim()
  if (!l) return prompt
  const p = prompt.trimEnd()
  return `${p}${p ? '\n\n' : ''}Clarified:\n${l}`
}

export const notesLine = (notes: readonly string[]): string => (notes.length ? `Relevant notes: ${notes.join(', ')}` : '')

/** POST /sessions held the start (protocol.ts HeldStart): nothing started, the questions came back. */
export const isHeld = (v: unknown): v is { held: 'clarify'; check: string; questions: Question[] } =>
  !!v && typeof v === 'object' && (v as { held?: unknown }).held === 'clarify' && Array.isArray((v as { questions?: unknown }).questions)

/** What start_helper tells a lead whose helper did not start. */
export const HELD_HELPER =
  'Not started: LARP read the brief as unclear. Answer the questions from what you know or ask the user, then call start_helper again with the same arguments and `answers` (one line per question). Or call it with ask_first: false to start it as it is.'

/** The manager's card and log line for a board start it held. */
export const heldTitle = (key: string): string => `${key} needs clarification`
export const heldWhy = (n: number): string => `the ticket leaves ${n === 1 ? 'one question' : `${n} questions`} open, so it was not started`

/** What follows `/ticket KEY` in a prompt (empty when nothing does), or null when the prompt does not start so. */
export function ticketWords(prompt: string | undefined, key: string | undefined): string | null {
  const head = key ? `/ticket ${key}` : null
  const p = prompt?.trim() ?? ''
  if (!head || !p.startsWith(head)) return null
  const rest = p.slice(head.length)
  // `/ticket ACME-21` is not a start of `/ticket ACME-2`.
  return rest && !/^\s/.test(rest) ? null : rest.trim()
}
