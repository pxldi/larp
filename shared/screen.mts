// A prompt that waits for the user, as the prompt card draws it.
import type { PromptKind } from './prompt-kind.mts'

export interface Choice {
  /** Position in the list, 0-based (the cursor moves over these). */
  i: number
  label: string
  /** The number Claude Code shows in front ("1"), if any; a digit key picks it directly. */
  n: string | null
  desc: string | null
  /** Multi-select: whether it is ticked. */
  checked: boolean | null
  /** "Type something else": the composer text becomes the answer. */
  other: boolean
  /** Multi-select: the line that sends the ticked ones. */
  submit: boolean
}

export interface Prompt {
  title: string | null
  /** What the prompt is about (command, file preview, plan), as screen lines. */
  body: string[]
  question: string | null
  choices: Choice[]
  cursor: number
  multi: boolean
  /** Why Claude Code asks, from the box above the question (a safety check, auto mode's limit, an ask rule). */
  reason?: string | null
  /** What it asks for, when the agent says so; unset, promptKind reads it off the title and choices. */
  kind?: PromptKind
  /** Who asks, as Claude Code names it after "from": "the general-purpose agent", "a subagent", "a workflow" … */
  from?: string | null
}
