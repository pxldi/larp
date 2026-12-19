#!/usr/bin/env node
// A fake `agy acp` for the daemon's tests. It logs its arguments and every message from the daemon to
// <FAKE_LOG>/<session>.args and .in, and does what <session>.events says, one JSON line each:
// {"update": …} a session update, {"ask": {…}} a permission request, {"end": {…}} the end of the open prompts.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const file = (ext: string): string => join(process.env.FAKE_LOG!, `${process.env.LARP_SESSION}.${ext}`)
const read = (ext: string): string => {
  try {
    return readFileSync(file(ext), 'utf8')
  } catch {
    return ''
  }
}
writeFileSync(file('args'), process.argv.slice(2).join('\n'))

const send = (m: object): void => void process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`)
const current: Record<string, string> = { model: 'gemini-4-neon', thought_level: 'high', mode: 'default' }
const options = () =>
  Object.entries({
    model: ['gemini-4-neon', 'claude-sonnet-5-5'],
    thought_level: ['low', 'medium', 'high'],
    mode: ['default', 'accept-edits', 'plan', 'auto']
  }).map(([id, all]) => ({ id, currentValue: current[id], options: all.map((value) => ({ value, name: value })) }))

let sessionId = ''
let prompts: number[] = []
const end = (result: object): void => {
  for (const id of prompts.splice(0)) send({ id, result: { stopReason: 'end_turn', ...result } })
}
createInterface({ input: process.stdin })
  .on('line', (line) => {
    appendFileSync(file('in'), `${line}\n`)
    const { id, method, params } = JSON.parse(line)
    if (method === 'initialize') send({ id, result: { protocolVersion: 1 } })
    else if (method === 'session/new' || method === 'session/resume') {
      sessionId = params.sessionId ?? `conv-${process.env.LARP_SESSION}`
      send({ id, result: { sessionId, configOptions: options() } })
    } else if (method === 'session/set_config_option') {
      current[params.configId] = params.value
      send({ id, result: { configOptions: options() } })
    } else if (method === 'session/prompt') prompts.push(id)
    else if (method === 'session/cancel') end({ stopReason: 'cancelled' })
  })
  .on('close', () => process.exit(0))

// Only what comes after the start: a resumed session does not play its old events again.
let seen = read('events').split('\n').length - 1
let asks = 1000
setInterval(() => {
  const rows = read('events').split('\n').slice(0, -1)
  for (const row of rows.slice(seen)) {
    const e = JSON.parse(row)
    if (e.update) send({ method: 'session/update', params: { sessionId, update: e.update } })
    if (e.ask)
      send({
        id: ++asks,
        method: 'session/request_permission',
        params: { sessionId, toolCall: e.ask, options: [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'reject', kind: 'reject_once' }] }
      })
    if (e.end) end(e.end)
  }
  seen = rows.length
}, 15)
