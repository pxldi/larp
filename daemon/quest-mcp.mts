// QUEST's MCP tools for every session, carried by the wusel MCP server each session already has: its
// tools/list adds QUEST's tools as `quest_<name>`, and their calls come here. The daemon holds the
// connection, so one refresh token has one owner however many sessions run. The connection is its own login
// ("wusel sessions" in QUEST's Connected apps), apart from the boards' login in the app, or a personal token.
// Kept in ~/.config/wusel/quest-mcp.json, readable by the owner only.
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { type Grant, revoke, TokenSource, type TokenSet } from '../shared/quest-oauth.mts'

export const PREFIX = 'quest_'

interface Stored {
  url: string
  grant?: Grant
  token?: string
}

export interface McpStatus {
  url: string
  via: 'oauth' | 'token'
}

type Fetch = typeof fetch

export class QuestMcp {
  #file: string
  /** schnipsel-mcp.json, where the connection was kept before QUEST's rename; moved to #file once. */
  #old: string | null
  #fetch: Fetch
  #stored: Stored | null | undefined
  #source: TokenSource | null = null
  #tools: { at: number; list: unknown[] } | null = null
  #id = 1

  constructor(o: { file?: string; old?: string; fetch?: Fetch } = {}) {
    const dir = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'wusel')
    this.#file = o.file ?? join(dir, 'quest-mcp.json')
    this.#old = o.old ?? (o.file ? null : join(dir, 'schnipsel-mcp.json'))
    this.#fetch = o.fetch ?? fetch
  }

  async #load(): Promise<Stored | null> {
    if (this.#stored !== undefined) return this.#stored
    if (this.#old && existsSync(this.#old) && !existsSync(this.#file)) await rename(this.#old, this.#file).catch(() => {})
    try {
      const s = JSON.parse(await readFile(this.#file, 'utf8')) as Stored
      this.#stored = s?.url && (s.grant || s.token) ? s : null
    } catch {
      this.#stored = null
    }
    return this.#stored
  }

  async #write(s: Stored | null): Promise<void> {
    this.#stored = s
    this.#tools = null
    if (!s) {
      await rm(this.#file, { force: true })
      return
    }
    await mkdir(dirname(this.#file), { recursive: true })
    await writeFile(`${this.#file}.tmp`, JSON.stringify(s), { mode: 0o600 })
    await rename(`${this.#file}.tmp`, this.#file)
  }

  #sourceFor(s: Stored, tokens?: TokenSet): TokenSource | null {
    if (!s.grant) return null
    this.#source ??= new TokenSource({
      grant: s.grant,
      tokens,
      fetch: this.#fetch,
      save: async (g) => {
        if (this.#stored?.grant) await this.#write({ ...this.#stored, grant: g })
      }
    })
    return this.#source
  }

  async status(): Promise<McpStatus | null> {
    const s = await this.#load()
    return s ? { url: s.url, via: s.grant ? 'oauth' : 'token' } : null
  }

  /** Use this connection from now on (after checking it answers); the one before is ended. */
  async set(b: { url?: unknown; grant?: Grant; tokens?: TokenSet; token?: unknown }): Promise<McpStatus> {
    const url = String(b.url ?? '').trim().replace(/\/+$/, '')
    if (!/^https?:\/\/[^/]+/.test(url)) throw new Error('url must start with http:// or https://')
    const next: Stored = b.grant ? { url, grant: { ...b.grant, url } } : { url, token: String(b.token ?? '').trim() }
    if (!next.grant && !next.token) throw new Error('A login or a token is needed')
    const before = await this.#load()
    this.#source = null
    this.#sourceFor(next, b.tokens)
    try {
      await this.#rpc(next, 'tools/list', {})
    } catch (e) {
      this.#source = null
      throw e
    }
    await this.#write(next)
    if (before?.grant && before.grant.refreshToken !== next.grant?.refreshToken) void revoke(before.grant, this.#fetch)
    return (await this.status())!
  }

  async off(): Promise<void> {
    const s = await this.#load()
    if (s?.grant) await revoke(s.grant, this.#fetch)
    this.#source = null
    await this.#write(null)
  }

  async #rpc(s: Stored, method: string, params: unknown): Promise<Record<string, unknown>> {
    const src = this.#sourceFor(s)
    const once = async (): Promise<Response> => {
      const token = src ? await src.token() : s.token!
      const res = await this.#fetch(`${s.url}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: this.#id++, method, params }),
        signal: AbortSignal.timeout(30_000)
      })
      if (res.status === 401 && src) src.invalidate(token)
      return res
    }
    let res = await once()
    if (res.status === 401 && src) res = await once()
    if (res.status === 401) throw new Error('QUEST refused the login for the sessions. Open Setup… in wusel and connect again.')
    if (!res.ok) throw new Error(`QUEST ${res.status}`)
    const m = (await res.json()) as { result?: Record<string, unknown>; error?: { message?: string } }
    if (m.error) throw new Error(m.error.message ?? 'QUEST MCP error')
    return m.result ?? {}
  }

  /** QUEST's tools with the prefix; none when no connection is set up or QUEST cannot be reached. */
  async tools(): Promise<unknown[]> {
    const s = await this.#load()
    if (!s) return []
    if (this.#tools && Date.now() - this.#tools.at < 10 * 60_000) return this.#tools.list
    try {
      const r = await this.#rpc(s, 'tools/list', {})
      const list = (Array.isArray(r.tools) ? r.tools : []).map((t: { name: string; description?: string }) => ({
        ...t,
        name: `${PREFIX}${t.name}`,
        description: `QUEST: ${t.description ?? t.name}`
      }))
      this.#tools = { at: Date.now(), list }
      return list
    } catch {
      return []
    }
  }

  /** One tool call, answered with QUEST's own result (content, isError). */
  async call(name: string, args: unknown): Promise<Record<string, unknown>> {
    const s = await this.#load()
    if (!s) throw new Error('QUEST is not connected for sessions')
    if (!name.startsWith(PREFIX)) throw new Error(`unknown tool ${name}`)
    return this.#rpc(s, 'tools/call', { name: name.slice(PREFIX.length), arguments: args ?? {} })
  }
}
