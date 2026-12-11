// Which rows of a chat view are new. Rows that were there when the view showed the session's history appear at
// once; only rows that come after that fade or reveal in.

export class FreshRows {
  private session: string | null = null
  private base: Set<string> | null = null

  /**
   * Call on every render with the session shown, whether its history has come in, and the ids of its rows.
   * The baseline waits for the history: before it, a chat can already have rows from elsewhere (a plan row from
   * the live task list), and a baseline of those would make every row of the history new.
   */
  update(session: string, loaded: boolean, ids: readonly string[]): void {
    if (session !== this.session) {
      this.session = session
      this.base = null
    }
    if (this.base == null && loaded) this.base = new Set(ids)
  }

  /**
   * The view shows again after it was hidden (a tab its pane kept): what came meanwhile is there at once, as a
   * tab in a browser shows its page as it is now, so it counts as seen.
   */
  settle(ids: readonly string[]): void {
    if (this.base) for (const id of ids) this.base.add(id)
  }

  /** A row that shows at once though it is new: it takes the place of something already on screen. */
  seen(id: string): void {
    this.base?.add(id)
  }

  /** A row that was there but hidden, and shows now: it comes in like a new one. */
  renew(id: string): void {
    this.base?.delete(id)
  }

  fresh(id: string): boolean {
    return this.base != null && !this.base.has(id)
  }
}
