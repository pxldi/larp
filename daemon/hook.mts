// Hook commands of leads and helpers, run by Claude Code on every matching event. Kept apart from
// cli.mts, which loads the daemon and node-pty: a gate check runs before every Bash call of a helper.
//
//   hook.mts gate <session-id>           PreToolUse (Bash): exit 2 with a message while the command's gate is shut
//   hook.mts compact-brief <session-id>  PreCompact: what the compaction must keep (nothing without helpers)
//   hook.mts crew <session-id>           SessionStart (compact): the roster again (nothing without helpers)
import { request } from 'node:http'
import { SOCKET } from './state.mts'

function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  return new Promise((ok, fail) => {
    const req = request({ socketPath: SOCKET, method, path, headers: { 'content-type': 'application/json' }, timeout: 10_000 }, (res) => {
      let raw = ''
      res.on('data', (c) => (raw += c))
      res.on('end', () => {
        try {
          const data = raw ? JSON.parse(raw) : {}
          if ((res.statusCode ?? 500) >= 400) fail(new Error(data.error ?? `HTTP ${res.statusCode}`))
          else ok(data as T)
        } catch (e) {
          fail(e as Error)
        }
      })
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', fail)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}

async function stdin(): Promise<string> {
  let raw = ''
  for await (const c of process.stdin) raw += c
  return raw
}

async function main(): Promise<void> {
  const [cmd, id] = process.argv.slice(2)
  const at = `/sessions/${encodeURIComponent(id ?? '')}`
  if (cmd === 'gate') {
    let command = ''
    try {
      command = String((JSON.parse(await stdin()) as { tool_input?: { command?: unknown } }).tool_input?.command ?? '')
    } catch {
      return
    }
    // A daemon that cannot be asked lets the command through: gates guard against slips, and a helper whose
    // daemon is gone has no lead to ask anyway.
    const r = await api<{ blocked: boolean; message?: string }>('POST', `${at}/gate`, { command }).catch(() => ({ blocked: false, message: '' }))
    if (r.blocked) {
      process.stderr.write(`${r.message}\n`)
      process.exit(2)
    }
    return
  }
  if (cmd === 'compact-brief' || cmd === 'crew') {
    const r = await api<{ text: string }>('GET', `${at}/${cmd}`).catch(() => null)
    if (r?.text) process.stdout.write(`${r.text}\n`)
    return
  }
  process.stderr.write('usage: hook.mts gate|compact-brief|crew <session-id>\n')
  process.exit(1)
}

void main()
