// Logging in to schnipsel through the browser (OAuth 2.1, authorization code with PKCE, loopback redirect as
// RFC 8252 describes for desktop apps), and keeping the access token fresh afterwards. schnipsel is its own OAuth
// server: access tokens last an hour, refresh tokens 30 days and change on every use. A replaced refresh token
// used again ends the connection, so exactly one TokenSource may hold a connection's refresh token.
// No Electron in here: main uses it for the boards, the daemon for the sessions' MCP tools, the tests directly.
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

type Fetch = typeof fetch

/** What a login leaves behind; enough to get access tokens for 30 days after the last refresh. */
export interface Grant {
  /** The schnipsel URL the person logged in on, without a trailing slash. */
  url: string
  clientId: string
  refreshToken: string
}

export interface TokenSet {
  accessToken: string
  refreshToken: string
  /** ms since the epoch. */
  expiresAt: number
}

/** An OAuth error answer (`invalid_grant`: the person disconnected wusel or 30 days passed; log in again). */
export class OAuthError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'OAuthError'
    this.code = code
  }
}

/** Login has to happen again: the connection is gone (disconnected, expired) or the client is unknown. */
export const needsLogin = (e: unknown): boolean => e instanceof OAuthError && (e.code === 'invalid_grant' || e.code === 'invalid_client')

export const LOOPBACK_REDIRECT = 'http://127.0.0.1/callback'

const clean = (url: string): string => url.trim().replace(/\/+$/, '')

export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

async function answer(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text()
  let body: Record<string, unknown> = {}
  try {
    body = JSON.parse(text) as Record<string, unknown>
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const code = typeof body.error === 'string' ? body.error : `http_${res.status}`
    throw new OAuthError(code, typeof body.error_description === 'string' ? body.error_description : `schnipsel answered ${res.status}`)
  }
  return body
}

async function post(f: Fetch, url: string, init: RequestInit): Promise<Record<string, unknown>> {
  let res: Response
  try {
    res = await f(url, { ...init, method: 'POST', signal: AbortSignal.timeout(20_000) })
  } catch (e) {
    throw new Error(`schnipsel at ${new URL(url).origin} not reachable: ${(e as Error).message}`)
  }
  return answer(res)
}

/** Dynamic client registration (RFC 7591) as a public client with the loopback redirect. */
export async function register(url: string, name: string, f: Fetch = fetch): Promise<string> {
  const b = await post(f, `${clean(url)}/oauth/register`, {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ client_name: name, redirect_uris: [LOOPBACK_REDIRECT], token_endpoint_auth_method: 'none' })
  })
  if (typeof b.client_id !== 'string') throw new Error('schnipsel did not return a client id')
  return b.client_id
}

export function authorizeUrl(url: string, o: { clientId: string; redirect: string; challenge: string; state: string }): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: o.clientId,
    redirect_uri: o.redirect,
    code_challenge: o.challenge,
    code_challenge_method: 'S256',
    state: o.state
  })
  return `${clean(url)}/oauth/authorize?${q}`
}

function tokens(b: Record<string, unknown>, now: number): TokenSet {
  if (typeof b.access_token !== 'string' || typeof b.refresh_token !== 'string') throw new Error('schnipsel returned no tokens')
  const secs = typeof b.expires_in === 'number' ? b.expires_in : 3600
  return { accessToken: b.access_token, refreshToken: b.refresh_token, expiresAt: now + secs * 1000 }
}

const form = (p: Record<string, string>): RequestInit => ({
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
  body: new URLSearchParams(p).toString()
})

export async function exchange(
  url: string,
  o: { clientId: string; code: string; redirect: string; verifier: string },
  f: Fetch = fetch,
  now = Date.now
): Promise<TokenSet> {
  const b = await post(
    f,
    `${clean(url)}/oauth/token`,
    form({ grant_type: 'authorization_code', code: o.code, client_id: o.clientId, redirect_uri: o.redirect, code_verifier: o.verifier })
  )
  return tokens(b, now())
}

export async function refresh(g: Grant, f: Fetch = fetch, now = Date.now): Promise<TokenSet> {
  const b = await post(f, `${clean(g.url)}/oauth/token`, form({ grant_type: 'refresh_token', refresh_token: g.refreshToken, client_id: g.clientId }))
  return tokens(b, now())
}

/** Ends the connection on schnipsel's side; failures are ignored (the token may be gone already). */
export async function revoke(g: Grant, f: Fetch = fetch): Promise<void> {
  await post(f, `${clean(g.url)}/oauth/revoke`, form({ token: g.refreshToken, client_id: g.clientId })).catch(() => {})
}

const PAGE = (title: string, text: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui,sans-serif;background:#0c0d0f;color:#e8e8ea;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h1 style="font-size:20px;font-weight:600">${title}</h1><p style="color:#9a9aa2">${text}</p></div>`

export interface LoginOptions {
  url: string
  /** Shown on schnipsel's consent page and in its Connected apps. */
  name: string
  /** Opens the authorize URL in the person's browser. */
  open: (url: string) => void | Promise<void>
  /** Give up after this long (default 5 minutes). */
  timeoutMs?: number
  signal?: AbortSignal
  fetch?: Fetch
  now?: () => number
}

/**
 * The whole browser login: register, listen on a free loopback port, open the authorize page, wait for the
 * redirect, trade the code for tokens. Resolves with the grant and the first access token.
 */
export async function loopbackLogin(o: LoginOptions): Promise<{ grant: Grant; tokens: TokenSet }> {
  const f = o.fetch ?? fetch
  const url = clean(o.url)
  const clientId = await register(url, o.name, f)
  const { verifier, challenge } = pkce()
  const state = randomBytes(16).toString('base64url')
  let settle!: (r: { code: string } | { error: string }) => void
  const result = new Promise<{ code: string } | { error: string }>((r) => (settle = r))
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (u.pathname !== '/callback') {
      res.writeHead(404).end()
      return
    }
    if (u.searchParams.get('state') !== state) {
      res.writeHead(400, { 'Content-Type': 'text/html' }).end(PAGE('Something went wrong', 'This answer was not for wusel. Start the login again.'))
      return
    }
    const code = u.searchParams.get('code')
    const error = u.searchParams.get('error')
    res
      .writeHead(code ? 200 : 400, { 'Content-Type': 'text/html' })
      .end(code ? PAGE('wusel is connected', 'You can close this tab and go back to wusel.') : PAGE('Not connected', 'You can close this tab.'))
    settle(code ? { code } : { error: error === 'access_denied' ? 'You declined the login in the browser.' : `schnipsel said: ${error ?? 'no code'}` })
  })
  await new Promise<void>((ok, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => ok())
  })
  const port = (server.address() as AddressInfo).port
  const redirect = `http://127.0.0.1:${port}/callback`
  const timer = setTimeout(() => settle({ error: 'The login timed out. Start it again.' }), o.timeoutMs ?? 5 * 60_000)
  const abort = (): void => settle({ error: 'Login cancelled.' })
  o.signal?.addEventListener('abort', abort, { once: true })
  try {
    await o.open(authorizeUrl(url, { clientId, redirect, challenge, state }))
    const r = await result
    if ('error' in r) throw new Error(r.error)
    const t = await exchange(url, { clientId, code: r.code, redirect, verifier }, f, o.now)
    return { grant: { url, clientId, refreshToken: t.refreshToken }, tokens: t }
  } finally {
    clearTimeout(timer)
    o.signal?.removeEventListener('abort', abort)
    server.close()
    server.closeAllConnections()
  }
}

/**
 * Access tokens for one connection. Refreshes a minute before expiry, one refresh at a time, and saves the new
 * refresh token before handing out the access token that came with it, so a crash cannot lose the connection.
 */
export class TokenSource {
  #grant: Grant
  #access: string | null
  #expiresAt: number
  #running: Promise<string> | null = null
  #save: (g: Grant) => Promise<void>
  #fetch: Fetch
  #now: () => number

  constructor(o: { grant: Grant; save: (g: Grant) => Promise<void>; tokens?: TokenSet; fetch?: Fetch; now?: () => number }) {
    this.#grant = o.grant
    this.#access = o.tokens?.accessToken ?? null
    this.#expiresAt = o.tokens?.expiresAt ?? 0
    this.#save = o.save
    this.#fetch = o.fetch ?? fetch
    this.#now = o.now ?? Date.now
  }

  get url(): string {
    return this.#grant.url
  }

  /** A current access token. */
  token(): Promise<string> {
    if (this.#access && this.#now() < this.#expiresAt - 60_000) return Promise.resolve(this.#access)
    this.#running ??= this.#refresh().finally(() => (this.#running = null))
    return this.#running
  }

  /** The server refused the token it gave out (a 401): the next call refreshes. */
  invalidate(token: string): void {
    if (this.#access === token) this.#access = null
  }

  async #refresh(): Promise<string> {
    const t = await refresh(this.#grant, this.#fetch, this.#now)
    this.#grant = { ...this.#grant, refreshToken: t.refreshToken }
    await this.#save(this.#grant)
    this.#access = t.accessToken
    this.#expiresAt = t.expiresAt
    return t.accessToken
  }
}
