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

  fresh(id: string): boolean {
    return this.base != null && !this.base.has(id)
  }
}
