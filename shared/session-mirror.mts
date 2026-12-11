// What the app keeps of the daemon's sessions. A removed session never comes back: an update that arrives after
// its removal (a daemon from before the fix sent one when the CLI exited) is dropped, and ids are never reused.
import type { DaemonEvent, Session } from './protocol.ts'

export class SessionMirror {
  readonly known = new Map<string, Session>()
  private gone = new Set<string>()

  /** Take a daemon event in. False: it is about a removed session, so nobody hears of it. */
  apply(e: DaemonEvent): boolean {
    if (e.type === 'removed') {
      this.forget(e.id)
      return true
    }
    if (e.type !== 'session') return true
    if (this.gone.has(e.session.id)) return false
    this.known.set(e.session.id, e.session)
    return true
  }

  /** The daemon does not know this session (any more). */
  forget(id: string): void {
    this.gone.add(id)
    this.known.delete(id)
  }

  /** What is known now; pass it to `sync` with the list asked for after this. */
  snapshot(): Map<string, Session> {
    return new Map(this.known)
  }

  /**
   * The daemon's whole list, asked for when `before` was taken. Returns the ids to drop: known then and missing
   * from the list. A session that started while the list was on its way is not in it and stays; one removed
   * meanwhile stays removed; one updated meanwhile keeps the update, which is newer than the list.
   */
  sync(list: Session[], before: Map<string, Session>): string[] {
    const listed = new Set(list.map((s) => s.id))
    const stale = [...before.keys()].filter((id) => !listed.has(id) && this.known.has(id))
    for (const id of stale) this.forget(id)
    for (const s of list) {
      const now = this.known.get(s.id)
      if (!this.gone.has(s.id) && (!now || now === before.get(s.id))) this.known.set(s.id, s)
    }
    return stale
  }
}

/** The daemon's answer for a session id it does not have (daemon.mts, 404 "no such session"). */
export function unknownSession(e: unknown): boolean {
  const x = e as { status?: unknown; message?: unknown } | null
  return x?.status === 404 && x.message === 'no such session'
}
