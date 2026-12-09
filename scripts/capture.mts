// Records what Claude Code's screen looks like in a given situation, as a test fixture for the screen
// reader (src/renderer/src/lib/screen.ts). Runs a real claude in a pty, feeds a headless xterm, types the
// steps, and saves the screen once the wanted text shows up.
//
//   node scripts/capture.mts <name> <dir> '<json steps>' [claude args …]
//   steps: [{ "send": "text" } | { "key": "\r" } | { "wait": "regex" } | { "save": true } | { "sleep": ms }]
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import headless from '@xterm/headless'
import * as pty from 'node-pty'

const [name, dir, raw, ...args] = process.argv.slice(2)
const steps = JSON.parse(raw) as ({ send: string } | { key: string } | { wait: string } | { save: true } | { sleep: number })[]
const cols = 110
const rows = 40
const term = new headless.Terminal({ cols, rows, allowProposedApi: true, scrollback: 2000 })
const env: Record<string, string> = {}
for (const [k, v] of Object.entries(process.env))
  if (v != null && !/^(CLAUDE|ANTHROPIC_|ELECTRON_)/.test(k) && k !== 'CLAUDECODE' && k !== 'NODE_OPTIONS') env[k] = v
env.TERM = 'xterm-256color'
const p = pty.spawn(process.env.CLAUDE ?? `${process.env.HOME}/.local/bin/claude`, args, { name: 'xterm-256color', cols, rows, cwd: dir, env })
p.onData((d) => term.write(d))

const screen = (): string[] => {
  const b = term.buffer.active
  const out: string[] = []
  for (let y = 0; y < rows; y++) out.push(b.getLine(b.viewportY + y)?.translateToString(true) ?? '')
  return out
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const saved: string[][] = []
try {
  for (const s of steps) {
    if ('send' in s) {
      p.write(s.send)
      await sleep(300)
      p.write('\r')
    } else if ('key' in s) p.write(s.key)
    else if ('sleep' in s) await sleep(s.sleep)
    else if ('wait' in s) {
      const re = new RegExp(s.wait, 'm')
      const until = Date.now() + 120_000
      while (!re.test(screen().join('\n'))) {
        if (Date.now() > until) throw new Error(`timeout waiting for ${s.wait}\n${screen().join('\n')}`)
        await sleep(250)
      }
      await sleep(700)
    } else if ('save' in s) saved.push(screen())
  }
} finally {
  p.kill()
}
const out = join(import.meta.dirname, '../test/fixtures', `${name}.json`)
writeFileSync(out, JSON.stringify(saved.length === 1 ? saved[0] : saved, null, 1))
console.log(`saved ${out}`)
for (const s of saved) console.log(s.join('\n'), '\n-----')
