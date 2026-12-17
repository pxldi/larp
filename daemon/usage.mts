// The plan usage the app last sent. The daemon uses fresh readings to route new helpers.
import type { Account, AccountUsage } from '../shared/accounts.mts'
import { bestAccount, type BestAccount } from '../shared/usage-routing.mts'

export class UsageBoard {
  private list: AccountUsage[] = []

  private readonly now: () => number

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  /** What the app sent; anything that is not a meter is dropped. */
  set(raw: unknown): void {
    const list = Array.isArray(raw) ? raw : []
    this.list = list.filter(
      (u): u is AccountUsage => !!u && typeof u === 'object' && typeof u.account?.id === 'string' && Array.isArray(u.windows) && u.windows.every((w: unknown) => !!w && typeof (w as { pct?: unknown }).pct === 'number')
    )
  }

  get(): AccountUsage[] {
    return this.list
  }

  /** The account with the most headroom for a new session (null: fewer than two, or no fresh numbers). */
  best(cfg: { model: string; effort: string; accounts: Account[] }, opts: { model?: string | null; prefer?: string | null }): BestAccount | null {
    return bestAccount(cfg, this.list, { ...opts, now: this.now() })
  }
}
