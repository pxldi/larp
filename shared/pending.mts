/** The command a permission prompt is about: what the card and the session list show. */
export interface PendingCall {
  description: string | null
  command: string
  /** The subagent's type when a subagent asks; null: the main thread. */
  agent: string | null
}
