// The app's side of the daemon socket (see shared/protocol.ts).
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type WebSocket from 'ws'
import type { DaemonEvent } from '../../shared/protocol'
import { APP_ID } from '../../shared/brand.mts'
import { daemonWs } from '../../shared/ipc.mts'
import { socketPath, stateDir } from '../../shared/paths.mts'

export const SOCKET = socketPath()

export function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  return new Promise((ok, fail) => {
    const req = request({ socketPath: SOCKET, method, path, headers: { 'content-type': 'application/json' } }, (res) => {
      let raw = ''
      res.on('data', (c) => (raw += c))
      res.on('end', () => {
        const data = raw ? JSON.parse(raw) : {}
        // The status goes along: a 404 "no such session" means the daemon has forgotten that session.
        if ((res.statusCode ?? 500) >= 400) fail(Object.assign(new Error(data.error ?? `HTTP ${res.statusCode}`), { status: res.statusCode }))
        else ok(data as T)
      })
    })
    req.on('error', fail)
    req.setTimeout(10_000, () => req.destroy(new Error('daemon timeout')))
    req.end(body ? JSON.stringify(body) : undefined)
  })
}

export function socket(path: string): WebSocket {
  return daemonWs(SOCKET, path)
}

function which(name: string): string | null {
  if (process.platform === 'win32') {
    for (const d of (process.env.PATH ?? '').split(delimiter)) if (d && existsSync(join(d, `${name}.exe`))) return join(d, `${name}.exe`)
    return null
  }
  for (const d of [join(homedir(), '.local/bin'), '/usr/local/bin', '/usr/bin', ...(process.env.PATH ?? '').split(':')])
    if (d && existsSync(join(d, name))) return join(d, name)
  return null
}

/**
 * Windows has no systemd: the daemon runs as a detached node process that outlives the app, with its output in
 * daemon.log. Claude Code's own variables stay out, as the Linux unit drops CLAUDECODE.
 */
function startDetached(node: string, appPath: string): void {
  mkdirSync(stateDir(), { recursive: true })
  const log = openSync(join(stateDir(), 'daemon.log'), 'a')
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('ELECTRON_')))
  const p = spawn(node, ['--no-warnings', join(appPath, 'daemon/cli.mts'), 'daemon'], { detached: true, windowsHide: true, stdio: ['ignore', log, log], env })
  p.on('error', () => {})
  p.unref()
  closeSync(log)
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * Reach the daemon, starting it if needed. Linux: the installed user unit if there is one, else a transient one;
 * either way it runs under the user's systemd, outside whatever started this app (sandbox, CLAUDE* env).
 * Windows: a detached process (startDetached).
 */
export async function ensureDaemon(appPath: string): Promise<void> {
  const up = (): Promise<boolean> =>
    api('GET', '/sessions')
      .then(() => true)
      .catch(() => false)
  if (await up()) return
  if (process.platform === 'win32') {
    const node = which('node')
    if (!node) throw new Error('node not found, cannot start the daemon')
    startDetached(node, appPath)
  } else await startUnit(appPath)
  for (let i = 0; i < 30; i++) {
    if (await up()) return
    await sleep(200)
  }
  throw new Error(`daemon not reachable (${SOCKET})`)
}

async function startUnit(appPath: string): Promise<void> {
  const unit = join(homedir(), `.config/systemd/user/${APP_ID}.service`)
  const node = which('node')
  const args = existsSync(unit)
    ? ['systemctl', '--user', 'start', `${APP_ID}.service`]
    : node
      ? ['systemd-run', '--user', '--collect', `--unit=${APP_ID}`, node, '--no-warnings', join(appPath, 'daemon/cli.mts'), 'daemon']
      : null
  if (!args) throw new Error('node not found, cannot start the daemon')
  await new Promise<void>((ok) => {
    const p = spawn(args[0], args.slice(1), { stdio: 'ignore' })
    p.on('exit', () => ok())
    p.on('error', () => ok())
  })
}

/** Daemon events with reconnect; `online` tells the window whether the daemon is there. */
export function followEvents(on: (e: DaemonEvent) => void, online: (up: boolean) => void): () => void {
  let ws: WebSocket | null = null
  let stopped = false
  let wait = 1000
  const connect = (): void => {
    if (stopped) return
    ws = socket('/events')
    ws.on('open', () => {
      wait = 1000
      online(true)
    })
    ws.on('message', (d) => {
      try {
        on(JSON.parse(String(d)) as DaemonEvent)
      } catch {
        /* ignore */
      }
    })
    ws.on('close', () => {
      online(false)
      if (!stopped) setTimeout(connect, (wait = Math.min(wait * 2, 15_000)))
    })
    ws.on('error', () => ws?.close())
  }
  connect()
  return () => {
    stopped = true
    ws?.close()
  }
}
