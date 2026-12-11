// LARP CLI: talk to the daemon over its unix socket.
import { request } from 'node:http'
import WebSocket from 'ws'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { waitsOn, waitsOnText } from '../shared/held.mts'
import { membership, type Project } from '../shared/projects.mts'
import { runDaemon, SOCKET } from './daemon.mts'
import { runMcp } from './mcp.mts'

const DETACH = '\x1d' // Ctrl+]

function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  return new Promise((ok, fail) => {
    const req = request({ socketPath: SOCKET, method, path, headers: { 'content-type': 'application/json' } }, (res) => {
      let raw = ''
      res.on('data', (c) => (raw += c))
      res.on('end', () => {
        const data = raw ? JSON.parse(raw) : {}
        if ((res.statusCode ?? 500) >= 400) fail(new Error(data.error ?? `HTTP ${res.statusCode}`))
        else ok(data as T)
      })
    })
    req.on('error', (e: NodeJS.ErrnoException) =>
      fail(e.code === 'ENOENT' || e.code === 'ECONNREFUSED' ? new Error(`daemon not running (${SOCKET})`) : e)
    )
    req.end(body ? JSON.stringify(body) : undefined)
  })
}

const DOT: Record<Session['status'], string> = {
  new: '\x1b[90m○\x1b[0m',
  working: '\x1b[33m●\x1b[0m',
  attention: '\x1b[31m●\x1b[0m',
  waiting: '\x1b[32m●\x1b[0m'
}
const LABEL: Record<Session['status'], string> = { new: 'new', working: 'working', attention: 'needs you', waiting: 'your turn' }

function ago(iso: string | null): string {
  if (!iso) return ''
  const s = (Date.now() - Date.parse(iso)) / 1000
  return s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`
}

/** `project`: only the sessions in the project of that name (any case); "other" for the ones in none. */
async function ls(project?: string): Promise<void> {
  const [list, projects] = await Promise.all([
    api<Session[]>('GET', '/sessions'),
    // A daemon from before projects has none.
    api<Project[]>('GET', '/projects').catch(() => [] as Project[])
  ])
  const of = membership(list, projects)
  const nameOf = (s: Session): string | null => projects.find((p) => p.id === of.get(s.id))?.name ?? null
  let all = list
  if (project !== undefined) {
    const want = project.trim().toLowerCase()
    const p = projects.find((x) => x.name.toLowerCase() === want)
    if (!p && want !== 'other') throw new Error(`no project named ${project}${projects.length ? ` (projects: ${projects.map((x) => x.name).join(', ')}, other)` : ''}`)
    all = list.filter((s) => (of.get(s.id) ?? null) === (p?.id ?? null))
  }
  if (!all.length) return console.log(project !== undefined ? `no sessions in ${project}` : 'no sessions')
  const width = Math.min(16, Math.max(5, ...projects.map((p) => p.name.length)))
  for (const s of all) {
    const held = waitsOn(s)
    // A turn that ended while helpers or background agents work on: not my turn yet.
    const state = !s.running
      ? `\x1b[90m◌ stopped  \x1b[0m`
      : held
        ? `\x1b[33m◎\x1b[0m ${waitsOnText(held)}`
        : `${DOT[s.status]} ${LABEL[s.status].padEnd(9)}`
    const dir = s.dir.replace(process.env.HOME ?? '', '~')
    // The project column only once there are projects.
    const proj = projects.length ? `${(nameOf(s) ?? '·').slice(0, width).padEnd(width)}  ` : ''
    console.log(`${state}  ${proj}${(s.key ?? s.name).padEnd(12)} ${ago(s.statusAt ?? s.createdAt).padStart(4)}  ${dir}  \x1b[90m${s.id.slice(0, 8)}\x1b[0m`)
  }
}

/** Raw terminal <-> session until Ctrl+] (detach) or the session ends. */
function attach(target: string): Promise<void> {
  return new Promise((done) => {
    const { columns: cols = 120, rows = 34 } = process.stdout
    const ws = new WebSocket(`ws+unix://${SOCKET}:/sessions/${encodeURIComponent(target)}/attach?cols=${cols}&rows=${rows}`)
    const stdin = process.stdin
    const restore = (): void => {
      if (stdin.isTTY) stdin.setRawMode(false)
      stdin.pause()
      process.stdout.off('resize', onResize)
    }
    const onResize = (): void =>
      ws.send(JSON.stringify({ t: 'resize', cols: process.stdout.columns, rows: process.stdout.rows }))
    ws.on('open', () => {
      if (stdin.isTTY) stdin.setRawMode(true)
      stdin.resume()
      stdin.on('data', (d) => {
        const s = d.toString('utf8')
        if (s === DETACH) return ws.close()
        ws.send(JSON.stringify({ t: 'in', d: s }))
      })
      process.stdout.on('resize', onResize)
    })
    ws.on('message', (d) => process.stdout.write(d.toString()))
    ws.on('close', (code, reason) => {
      restore()
      process.stdout.write(code === 4004 ? `\nlarp: ${reason}\n` : '\n\x1b[90m[detached]\x1b[0m\n')
      done()
    })
    ws.on('error', (e) => {
      restore()
      console.error(`larp: ${e.message}`)
      done()
    })
  })
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2)
  const flag = (name: string): string | undefined => {
    const i = rest.indexOf(`--${name}`)
    return i >= 0 ? rest.splice(i, 2)[1] : undefined
  }
  switch (cmd) {
    case undefined:
    case 'ls':
      return ls(flag('project'))
    case 'mcp':
      return runMcp()
    case 'daemon':
      return runDaemon()
    case 'new': {
      const key = flag('key')
      const prompt = flag('prompt')
      const account = flag('account')
      const name = flag('name')
      const dir = rest[0] ?? process.cwd()
      const { columns: cols, rows } = process.stdout
      const s = await api<Session>('POST', '/sessions', { dir, key, prompt, account, name, cols, rows })
      return attach(s.id)
    }
    case 'attach':
    case 'a': {
      const s = await api<Session>('GET', `/sessions/${encodeURIComponent(rest[0] ?? '')}`)
      if (!s.running) await api('POST', `/sessions/${s.id}/resume`, { cols: process.stdout.columns, rows: process.stdout.rows })
      return attach(s.id)
    }
    case 'kill':
      await api('POST', `/sessions/${encodeURIComponent(rest[0])}/kill`)
      return
    case 'rm':
      await api('DELETE', `/sessions/${encodeURIComponent(rest[0])}`)
      return
    case 'watch': {
      const ws = new WebSocket(`ws+unix://${SOCKET}:/events`)
      ws.on('message', (d) => {
        const e = JSON.parse(d.toString()) as DaemonEvent
        if (e.type === 'session')
          console.log(`${DOT[e.session.status]} ${e.session.key ?? e.session.name}  ${e.session.running ? LABEL[e.session.status] : 'stopped'}`)
        else if (e.type === 'removed') console.log(`removed ${e.id}`)
        else console.log(`projects: ${e.projects.map((p) => p.name).join(', ') || 'none'}`)
      })
      return
    }
    default:
      console.log(`larp — LARP, Live Agent Runtime Panel: agent sessions that keep running

  larp [ls] [--project NAME]         list sessions (NAME "other": the ones in no project)
  larp new [dir] [--key K] [--prompt P] [--account A] [--name N]
                                      start one and attach
  larp attach <key|id>               attach (resumes a stopped one); Ctrl+] detaches
  larp kill <key|id>                 stop the claude process (resumable)
  larp rm <key|id>                   forget a session
  larp watch                         follow status changes
  larp daemon                        run the daemon (usually via systemd)`)
  }
}

main().catch((e: Error) => {
  console.error(`larp: ${e.message}`)
  process.exit(1)
})
