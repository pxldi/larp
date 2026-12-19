// What one of Claude Code's prompts asks for: a question (AskUserQuestion), a permission, plan approval or folder
// trust. The prompt card shows the kind (src/renderer/src/lib/promptcard.mts). Unknown prompts are permissions.
// `dialog` is none of Claude Code's prompts: one of its own dialogs (a settings form such as the auto mode setup,
// or one LARP does not know), read by shared/screen.mts as a form or a dialog. Only the user answers it.
import type { Prompt } from './screen.mts'

export type PromptKind = 'question' | 'permission' | 'plan' | 'trust' | 'dialog'

/** What the prompt asks for, from its title and choices. */
export function promptKind(p: Pick<Prompt, 'title' | 'choices' | 'kind'>): PromptKind {
  if (p.kind) return p.kind
  const t = p.title ?? ''
  const labels = p.choices.map((c) => c.label)
  if (/^Accessing workspace\b/i.test(t) || labels.some((l) => /\btrust this folder\b/i.test(l))) return 'trust'
  if (/^(Ready to code\?|Exit plan mode\?)/i.test(t) || labels.some((l) => /^Yes, manually approve edits\b/i.test(l))) return 'plan'
  if (/^(Ask\b|Question\b)/.test(t) || p.choices.some((c) => c.other)) return 'question'
  return 'permission'
}

/** Whether a digit typed into the empty composer starts an answer of my own; otherwise it picks that choice. */
export const digitsType = (p: Pick<Prompt, 'title' | 'choices' | 'kind'>): boolean => promptKind(p) === 'question' && p.choices.some((c) => c.other)
