// A fake Claude Code for the daemon tests, started by the Agent SDK as `node <name>.fake.mjs <the CLI's arguments>`.
// It speaks the SDK's stream-json protocol over stdin and stdout. What it does comes from the spec that
// test/fake-cli.mts writes; file names in it may use $NAME, ${NAME} and ${NAME-default} from the environment.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

export function runFake(spec) {
  // The SDK writes --model=opus; the tests read it as --model opus.
  const args = process.argv.slice(2).flatMap((a) => /^--[\w-]+=/.test(a) ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a])
  const expand = (s) =>
    s
      .replace(/\$\*/g, args.join(' '))
      .replace(/\$\{(\w+)-([^}]*)\}/g, (_, k, d) => process.env[k] ?? d)
      .replace(/\$\{(\w+)\}|\$(\w+)/g, (_, a, b) => process.env[a ?? b] ?? '')
  const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`)
  // A CLI that fails says so on stderr: stdout carries the protocol.
  const end = (out, code) => process.stderr.write(out, () => process.exit(code))

  if (spec.argv) writeFileSync(expand(spec.argv), args.map((a) => `${a}\n`).join(''))
  if (spec.argsLine) appendFileSync(expand(spec.argsLine), `${args.join(' ')}\n`)
  if (spec.log) appendFileSync(expand(spec.log.file), `${expand(spec.log.line)}\n`)

  let hooks = {}
  // What a current Claude Code confirms in its answer to `initialize`; the SDK ends the session without it.
  const applied = {
    hooks_applied: true, settings_applied: true, managed_settings_applied: true, mcp_servers_applied: true,
    disallowed_tools_applied: true, additional_directories_applied: true, claude_code_version: '2.1.353'
  }
  let n = 0
  const ask = (request) => send({ type: 'control_request', request_id: `fake-${++n}`, request })
  const textOf = (content) => (typeof content === 'string' ? content : content.map((b) => b.text ?? `[${b.type}]`).join('\n'))

  createInterface({ input: process.stdin })
    .on('line', (line) => {
      if (!line.trim()) return
      const msg = JSON.parse(line)
      if (msg.type === 'control_request') {
        const { request_id, request } = msg
        if (spec.control) appendFileSync(expand(spec.control), `${JSON.stringify(request)}\n`)
        if (request.subtype === 'initialize') hooks = request.hooks ?? {}
        const response =
          request.subtype === 'initialize'
            ? { commands: [], agents: [], output_style: 'default', available_output_styles: ['default'], models: [], account: {}, ...applied }
            : request.subtype === 'set_permission_mode'
              ? { mode: request.mode }
              : {}
        send({ type: 'control_response', response: { subtype: 'success', request_id, response } })
      } else if (msg.type === 'control_response') {
        if (spec.control) appendFileSync(expand(spec.control), `${JSON.stringify(msg)}\n`)
      } else if (msg.type === 'user') {
        const text = textOf(msg.message.content)
        if (spec.failIf && text.startsWith(spec.failIf.has)) return end(spec.failIf.out, spec.failIf.code)
        if (spec.input) appendFileSync(expand(spec.input), `${text}\n`)
      }
    })
    .on('close', () => process.exit(0))

  const events = spec.events ? expand(spec.events) : null
  const die = spec.dieWhen ? expand(spec.dieWhen.file) : null
  const timer = setInterval(() => {
    if (events && existsSync(events)) {
      const lines = readFileSync(events, 'utf8').split('\n').filter(Boolean)
      rmSync(events, { force: true })
      for (const e of lines.map((l) => JSON.parse(l))) {
        if (e.hook) {
          for (const m of hooks[e.hook] ?? [])
            for (const callback_id of m.hookCallbackIds)
              if (!m.matcher || new RegExp(`^(${m.matcher})$`).test(e.payload.tool_name ?? ''))
                ask({ subtype: 'hook_callback', callback_id, input: { ...e.payload, hook_event_name: e.hook } })
        } else if (e.request) ask(e.request)
        else send(e.message)
      }
    }
    if (die && existsSync(die)) {
      clearInterval(timer)
      end(spec.dieWhen.out, spec.dieWhen.code)
    }
  }, 10)
  // A CLI that takes its time to exit, as Claude Code does.
  if (spec.hangup != null) for (const sig of ['SIGHUP', 'SIGTERM']) process.on(sig, () => setTimeout(() => process.exit(0), spec.hangup))
}
