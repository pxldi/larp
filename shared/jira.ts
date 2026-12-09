// The Jira-only part of the board: Confluence pages (a capability of a tracker, see shared/board.ts).
// The renderer reaches it as window.jira, channels `jira:*` in main.
export interface ConfluencePage {
  id: string
  title: string
  space: { key: string; name: string } | null
  updated: string | null
  author: { name: string; avatar: string | null } | null
  /** Rendered page body (still to be sanitised in the renderer). */
  html: string
  url: string
}

export interface JiraApi {
  /** A Confluence page of the tracker's site. */
  confluence(tracker: string, url: string): Promise<ConfluencePage>
  /** A Confluence page should open as a tab. */
  onPage(cb: (url: string) => void): () => void
}
