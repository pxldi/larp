// LARP CLI: talk to the local daemon (unix socket) or any paired remote Tailscale node (`--node <name>`).
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { AGENT_KINDS, isAgentKind } from '../shared/agent-kind.mts'
import { claimPairUri, createLocalTransport, createRemoteTransport, type DaemonTransport } from '../shared/node-client.mts'
import { RemoteNodeStore } from '../shared/nodes-store.mts'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { backgroundOf, waitsOn, withBackground, waitsOnText } from '../shared/held.mts'
import { blockedLabel, endedBlocked } from '../shared/blocked.mts'
import { findProject, membership, moveTarget, type Project } from '../shared/projects.mts'
import type { NodeIdentity, PairOffer, PairedClient, RemotePeer, RemoteStatus } from '../shared/remote.mts'
import { runDaemon, SOCKET } from './daemon.mts'
import { runMcp } from './mcp.mts'

const DETACH = '\x1d' // Ctrl+]

let activeTransport: DaemonTransport = createLocalTransport(SOCKET)

async function selectNode(nodeRef: string | undefined): Promise<void> {
  if (!nodeRef || nodeRef.toLowerCase() === 'local') {
    activeTransport = createLocalTransport(SOCKET)
    return
  }
  const store = new RemoteNodeStore()
  await store.load()
  const found = store.find(nodeRef)
  if (!found) {
    const names = store.all().map((n) => n.name)
    throw new Error(`no remote node named "${nodeRef}"${names.length ? ` (known: ${names.join(', ')})` : ' (run `larp remote add <atlas://pair?...>` first)'}`)
  }
  activeTransport = createRemoteTransport({ id: found.id, url: found.url, token: found.token })
}

function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  return activeTransport.api<T>(method, path, body).catch((e: NodeJS.ErrnoException) => {
    if (activeTransport.local && (e.code === 'ENOENT' || e.code === 'ECONNREFUSED')) throw new Error(`daemon not running (${SOCKET})`)
    throw e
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
        : endedBlocked(s)
          ? `${DOT[s.status]} ${blockedLabel(endedBlocked(s)!)}`
          : `${DOT[s.status]} ${withBackground(LABEL[s.status], backgroundOf(s)).padEnd(9)}`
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
    const ws = activeTransport.ws(`/sessions/${encodeURIComponent(target)}/attach?cols=${cols}&rows=${rows}`)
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

/** `larp project …`: the sidebar's projects (shared/projects.mts). */
async function project([sub = 'ls', ...args]: string[]): Promise<void> {
  const list = await api<Project[]>('GET', '/projects')
  switch (sub) {
    case 'ls': {
      if (!list.length) return console.log('no projects')
      const sessions = await api<Session[]>('GET', '/sessions')
      const of = membership(sessions, list)
      for (const p of list) {
        const n = sessions.filter((s) => !s.archived && of.get(s.id) === p.id).length
        console.log(`${p.name}  \x1b[90m${p.id} · ${p.color} · ${n} session${n === 1 ? '' : 's'}\x1b[0m`)
        for (const f of p.folders) console.log(`  ${f.replace(homedir(), '~')}`)
      }
      return
    }
    case 'add': {
      if (!args[0]) throw new Error('larp project add NAME [FOLDER…]')
      const p = await api<Project>('POST', '/projects', { name: args[0], folders: args.slice(1).map((f) => (f.startsWith('~') || isAbsolute(f) ? f : resolve(f))) })
      return console.log(`made ${p.name} (${p.id})`)
    }
    case 'rename': {
      if (args.length < 2) throw new Error('larp project rename NAME NEW')
      const p = await api<Project>('PATCH', `/projects/${findProject(list, args[0]).id}`, { name: args.slice(1).join(' ') })
      return console.log(`renamed to ${p.name}`)
    }
    case 'rm': {
      if (!args[0]) throw new Error('larp project rm NAME')
      const p = findProject(list, args.join(' '))
      await api('DELETE', `/projects/${p.id}`)
      return console.log(`deleted ${p.name}`)
    }
  }
  throw new Error(`larp project: no command ${sub} (ls, add, rename, rm)`)
}

/** `larp remote …`: Tailscale remote access for this node (shared/remote.mts). */
async function remote([sub = 'status', ...rest]: string[]): Promise<void> {
  const args = [...rest]
  const flag = (name: string): string | undefined => {
    const i = args.indexOf(`--${name}`)
    return i >= 0 ? args.splice(i, 2)[1] : undefined
  }
  const has = (name: string): boolean => {
    const i = args.indexOf(`--${name}`)
    if (i < 0) return false
    args.splice(i, 1)
    return true
  }
  switch (sub) {
    case 'status': {
      const s = await api<RemoteStatus>('GET', '/remote/status')
      console.log(`node      ${s.node.name} (${s.node.id})`)
      console.log(`remote    ${s.config.enabled ? (s.listening ? `on (${s.listenUrl})` : 'enabled (not listening)') : 'off'}`)
      console.log(`tailscale ${s.tailscale.running ? `connected as ${s.tailscale.userLogin ?? 'unknown'} (${s.tailscale.dnsName ?? 'no MagicDNS'})` : s.tailscale.error ?? 'offline'}`)
      console.log(`serve     ${s.serveUrl ? `${s.serveUrl} (${s.tailscale.serveActive ? 'active' : 'inactive'})` : 'unavailable'}`)
      console.log(`clients   ${s.clients.length} paired`)
      return
    }
    case 'enable': {
      const portRaw = flag('port')
      const httpsRaw = flag('https-port')
      const name = flag('name')
      const allow = flag('allow')
      const noServe = has('no-serve')
      const patch: Record<string, unknown> = { enabled: true, configureServe: !noServe }
      if (portRaw !== undefined) patch.port = Number(portRaw)
      if (httpsRaw !== undefined) patch.servePort = Number(httpsRaw)
      if (name !== undefined) patch.name = name
      if (allow !== undefined) patch.allowedUsers = allow.split(',').map((u) => u.trim()).filter(Boolean)
      const s = await api<RemoteStatus & { serveError?: string | null }>('PATCH', '/remote/config', patch)
      console.log(`remote enabled on ${s.listenUrl}`)
      if (s.serveUrl) console.log(`tailscale serve: ${s.serveUrl} (${s.tailscale.serveActive ? 'active' : 'pending'})`)
      if (s.serveError) console.error(`warning: tailscale serve failed: ${s.serveError}`)
      return
    }
    case 'disable': {
      const keepServe = has('keep-serve')
      const s = await api<RemoteStatus & { serveError?: string | null }>('PATCH', '/remote/config', {
        enabled: false,
        configureServe: !keepServe
      })
      console.log('remote disabled')
      if (s.serveError) console.error(`warning: tailscale serve off failed: ${s.serveError}`)
      return
    }
    case 'pair': {
      const name = flag('name')
      const offer = await api<PairOffer>('POST', '/remote/pair', name ? { name } : {})
      console.log(`Pair node "${offer.name}" (${offer.url})`)
      console.log(`Expires: ${offer.expiresAt}`)
      console.log(`\n${offer.uri}\n`)
      console.log(`Code: ${offer.code}`)
      return
    }
    case 'clients': {
      const list = await api<PairedClient[]>('GET', '/remote/clients')
      if (!list.length) return console.log('no paired clients')
      for (const c of list) {
        const seen = c.lastSeenAt ? `last seen ${ago(c.lastSeenAt)} ago` : 'never seen'
        console.log(`${c.id}  ${c.name.padEnd(20)}  ${(c.userLogin ?? '-').padEnd(24)}  ${seen}`)
      }
      return
    }
    case 'revoke': {
      if (!args[0]) throw new Error('larp remote revoke <client-id>')
      await api('DELETE', `/remote/clients/${encodeURIComponent(args[0])}`)
      return console.log(`revoked ${args[0]}`)
    }
    case 'peers': {
      const r = await api<{ peers: RemotePeer[] }>('GET', '/remote/peers')
      if (!r.peers.length) return console.log('no Tailscale peers found')
      for (const p of r.peers) {
        const dot = p.online ? '\x1b[32m●\x1b[0m' : '\x1b[90m○\x1b[0m'
        const tag = p.self ? ' (self)' : ''
        console.log(`${dot} ${(p.hostName + tag).padEnd(24)} ${(p.dnsName || '-').padEnd(36)} ${p.os}`)
      }
      return
    }
    case 'add': {
      const uri = args[0]
      if (!uri) throw new Error('larp remote add <atlas://pair?...> [--name DEVICE_NAME]')
      const deviceName = flag('name')
      const { url, token, node } = await claimPairUri(uri, deviceName)
      const store = new RemoteNodeStore()
      await store.load()
      await store.upsert({ id: node.id, name: node.name, url, token })
      return console.log(`paired node "${node.name}" (${url}) — use: larp --node ${node.name} ls`)
    }
    case 'rm': {
      if (!args[0]) throw new Error('larp remote rm <name|id>')
      const store = new RemoteNodeStore()
      await store.load()
      const removed = await store.remove(args.join(' '))
      if (!removed) throw new Error(`no saved remote node "${args.join(' ')}"`)
      return console.log(`removed remote node "${removed.name}" (${removed.url})`)
    }
  }
  throw new Error(`larp remote: no command ${sub} (status, enable, disable, pair, clients, revoke, peers, add, rm)`)
}

/** `larp nodes`: list local + saved remote Tailscale nodes with live reachability. */
async function listNodes(): Promise<void> {
  const local = createLocalTransport(SOCKET)
  const localInfo = await local.api<NodeIdentity>('GET', '/node/info', undefined, 2500).catch(() => null)
  console.log(
    `${localInfo ? '\x1b[32m●\x1b[0m' : '\x1b[90m○\x1b[0m'} ${'local'.padEnd(20)} ${(localInfo?.name ?? 'local daemon').padEnd(22)} ${localInfo ? `v${localInfo.version}` : 'offline'}`
  )
  const store = new RemoteNodeStore()
  const saved = await store.load()
  await Promise.all(
    saved.map(async (n) => {
      const t = createRemoteTransport({ id: n.id, url: n.url, token: n.token })
      const info = await t.api<NodeIdentity>('GET', '/node/info', undefined, 4000).catch((e: Error) => e)
      const ok = !(info instanceof Error)
      const dot = ok ? '\x1b[32m●\x1b[0m' : '\x1b[31m○\x1b[0m'
      const detail = ok ? `v${info.version} · ${info.platform}` : info.message
      console.log(`${dot} ${n.name.padEnd(20)} ${n.url.padEnd(42)} ${detail}`)
    })
  )
}

async function main(): Promise<void> {
  const argv = [...process.argv.slice(2)]
  let nodeRef: string | undefined = process.env.LARP_NODE
  const ni = argv.indexOf('--node')
  if (ni >= 0) nodeRef = argv.splice(ni, 2)[1]
  const [cmd, ...rest] = argv
  const flag = (name: string): string | undefined => {
    const i = rest.indexOf(`--${name}`)
    return i >= 0 ? rest.splice(i, 2)[1] : undefined
  }
  if (cmd !== 'daemon' && cmd !== 'mcp' && cmd !== 'nodes') await selectNode(nodeRef)
  switch (cmd) {
    case undefined:
    case 'ls':
      return ls(flag('project'))
    case 'nodes':
      return listNodes()
    case 'mcp':
      return runMcp()
    case 'daemon':
      return runDaemon()
    case 'new': {
      const agent = flag('agent')
      if (agent !== undefined && !isAgentKind(agent)) throw new Error(`--agent must be one of ${AGENT_KINDS.join(', ')}`)
      const key = flag('key')
      const prompt = flag('prompt')
      const account = flag('account')
      const name = flag('name')
      const dir = rest[0] ?? process.cwd()
      const { columns: cols, rows } = process.stdout
      const s = await api<Session>('POST', '/sessions', { dir, key, prompt, account, name, agent, cols, rows })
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
    case 'project':
      return project(rest)
    case 'remote':
      return remote(rest)
    case 'mv': {
      // larp mv <session> <project|other|auto>
      if (rest.length < 2) throw new Error('larp mv <session> <project | other | auto>')
      const list = await api<Project[]>('GET', '/projects')
      const s = await api<Session>('PATCH', `/sessions/${encodeURIComponent(rest[0])}`, { project: moveTarget(list, rest.slice(1).join(' ')) })
      const p = membership([s], list).get(s.id)
      return console.log(`${s.key ?? s.name}: ${list.find((x) => x.id === p)?.name ?? 'Other'}${s.project === undefined ? ' (by folder)' : ''}`)
    }
    case 'watch': {
      const ws = activeTransport.ws('/events')
      ws.on('message', (d) => {
        const e = JSON.parse(d.toString()) as DaemonEvent
        if (e.type === 'session')
          console.log(`${DOT[e.session.status]} ${e.session.key ?? e.session.name}  ${e.session.running ? LABEL[e.session.status] : 'stopped'}`)
        else if (e.type === 'removed') console.log(`removed ${e.id}`)
        else if (e.type === 'projects') console.log(`projects: ${e.projects.map((p) => p.name).join(', ') || 'none'}`)
        else if (e.type === 'project-change') console.log(`${e.byName} ${e.text}`)
      })
      return
    }
    default:
      console.log(`larp — LARP, Live Agent Runtime Panel: agent sessions that keep running

  larp [--node N] [ls] [--project P] list sessions (N: local or paired Tailscale node name)
  larp nodes                         list local and paired remote Tailscale nodes
  larp [--node N] new [dir] [--key K] [--prompt P] [--account A] [--name N] [--agent claude|agy|codex|omp]
                                      start one and attach
  larp [--node N] attach <key|id>    attach (resumes a stopped one); Ctrl+] detaches
  larp [--node N] kill | rm <key|id> stop or forget a session
  larp project [ls|add|rename|rm]    manage projects
  larp mv <key|id> <project|other|auto>
                                      put a session in a project by hand; auto: by its folder again
  larp watch                         follow status changes
  larp remote status                 show Tailscale remote status for this node
  larp remote enable [--port P] [--https-port 8443] [--name N] [--allow U1,U2] [--no-serve]
                                      expose this node over Tailscale Serve
  larp remote disable [--keep-serve] disable remote access
  larp remote pair [--name LABEL]    create a one-time pairing URI for Desktop or Android
  larp remote add <atlas://pair?...> pair this CLI with a remote Tailscale node
  larp remote rm <name|id>           remove a paired remote node
  larp remote clients | revoke <id>  list or revoke paired remote clients
  larp remote peers                  list Tailscale peers visible to this node
  larp daemon                        run the daemon (usually via systemd)`)
  }
}

main().catch((e: Error) => {
  console.error(`larp: ${e.message}`)
  process.exit(1)
})
