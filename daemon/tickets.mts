// The sessions' ticket tools, the daemon's part: it lists the boards open to sessions from trackers.json (which holds
// no secrets) and relays each call to the app, which holds the board logins and runs it (src/main/board/tickets.mts).
// The app keeps one socket open for that (/tickets/app); exactly one app gets each call, so a write never runs twice.
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, resolve, sep } from 'node:path'
import type { WebSocket } from 'ws'
import { expandHome } from '../shared/paths.mts'
import { ticketBoards, type TicketBoard } from '../shared/trackers-config.mts'
import { ATTACH_BYTES, ATTACH_FILES, type AttachFile, type TicketAnswerMsg, type TicketCallMsg, type TicketWrite } from '../shared/tickets.mts'

/**
 * The files ticket_attach names, checked before anything reaches the app: relative paths go from the session's
 * folder, each must be a regular file (links followed) of at most 25 MB. Only paths travel on; the app reads the
 * bytes itself, so no file content passes through the model or the MCP pipe.
 *
 * `within`: a folder every file must lie in, links followed. For a session that may run in a sandbox (OMP): the
 * app reads the bytes outside it, so without this the session could send off any file the user can read.
 */
export async function checkFiles(raw: unknown, base: string, within?: string): Promise<AttachFile[]> {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []
  if (!list.length) throw new Error('paths: one or more files')
  if (list.length > ATTACH_FILES) throw new Error(`At most ${ATTACH_FILES} files per call`)
  const root = within === undefined ? null : await realpath(within)
  const out: AttachFile[] = []
  for (const p of list) {
    if (typeof p !== 'string' || !p.trim()) throw new Error('paths: file paths as text')
    const given = expandHome(p.trim())
    const abs = isAbsolute(given) ? given : resolve(base, given)
    let real: string
    try {
      real = await realpath(abs)
    } catch {
      throw new Error(`${p}: no such file`)
    }
    if (root !== null && !real.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error(`${p}: outside this session's folder; only files in it can be attached`)
    const st = await stat(real)
    if (!st.isFile()) throw new Error(`${p}: not a regular file`)
    if (st.size > ATTACH_BYTES) throw new Error(`${p}: ${Math.ceil(st.size / 1048576)} MB, more than the 25 MB a file may have`)
    if (!st.size) throw new Error(`${p}: empty`)
    out.push({ path: real, name: basename(abs), size: st.size })
  }
  return out
}

export const APP_GONE =
  'The LARP app is not running. Ticket tools work only while it runs, because it holds the board logins. Tell the user to open LARP, then try again.'
const CALL_MS = 60_000

export class TicketRelay {
  #file: string
  #app: WebSocket | null = null
  #pending = new Map<string, { ok: (m: TicketAnswerMsg) => void; timer: NodeJS.Timeout }>()
  #n = 0
  #ms: number

  /** `file`: trackers.json in the config folder. */
  constructor(file: string, o: { callMs?: number } = {}) {
    this.#file = file
    this.#ms = o.callMs ?? CALL_MS
  }

  async boards(): Promise<TicketBoard[]> {
    const raw = await readFile(this.#file, 'utf8').catch(() => null)
    if (raw == null) return []
    try {
      return ticketBoards(JSON.parse(raw))
    } catch {
      return []
    }
  }

  get connected(): boolean {
    return !!this.#app
  }

  /** The app's socket; a newer one replaces the older (the app restarted). */
  attach(ws: WebSocket): void {
    this.#app?.close()
    this.#app = ws
    ws.on('message', (raw) => {
      let m: TicketAnswerMsg
      try {
        m = JSON.parse(String(raw)) as TicketAnswerMsg
      } catch {
        return
      }
      const p = this.#pending.get(m.id)
      if (!p) return
      clearTimeout(p.timer)
      this.#pending.delete(m.id)
      p.ok(m)
    })
    ws.on('close', () => {
      if (this.#app !== ws) return
      this.#app = null
      // Calls in flight on that app get no answer now: they fail rather than wait for the timeout.
      for (const [id, p] of this.#pending) {
        clearTimeout(p.timer)
        p.ok({ id, ok: false, error: APP_GONE })
      }
      this.#pending.clear()
    })
  }

  async call(by: { id: string; name: string }, tool: string, args: Record<string, unknown>, ms = this.#ms): Promise<{ result: unknown; wrote?: TicketWrite }> {
    const app = this.#app
    if (!app || app.readyState !== app.OPEN) throw new Error(APP_GONE)
    const id = `t${++this.#n}`
    const answer = await new Promise<TicketAnswerMsg>((ok) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id)
        ok({ id, ok: false, error: `The LARP app did not answer within ${Math.round(ms / 1000)} s; the board may be slow. Check the ticket before trying a write again.` })
      }, ms)
      this.#pending.set(id, { ok, timer })
      const msg: TicketCallMsg = { id, tool, args, by }
      app.send(JSON.stringify(msg))
    })
    if (!answer.ok) throw new Error(answer.error)
    return { result: answer.result, ...(answer.wrote ? { wrote: answer.wrote } : {}) }
  }
}
