// daemon/status-hook.mts is the Windows form of the status hooks and the status line. Each mode must leave the same
// files as the POSIX one-liner it stands in for (compared where sh exists), and the status line command must run in
// Git Bash and in PowerShell alike, from a folder with a space in its name.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { callHookCommand, execHook, keepHookCommand, lineCommand } from '../daemon/claude-cli.mts'

const win = process.platform === 'win32'
after(() => rmSync(tmp, { recursive: true, force: true }))
const dir = join(tmp, 'state dir')
mkdirSync(dir, { recursive: true })
const read = (f: string): string | null => (existsSync(f) ? readFileSync(f, 'utf8') : null)
const exec = (input: string, ...args: string[]): string => execFileSync(process.execPath, execHook(...args).args, { input, encoding: 'utf8' })
const sh = (input: string, command: string): string => execFileSync('sh', ['-c', command], { input, encoding: 'utf8' })

/** Runs one hook both ways (exec form; sh one-liner off Windows) from the same start and returns what each left. */
function both(start: Record<string, string>, input: string, execArgs: (d: string) => string[], shCmd: (d: string) => string, files: string[]): string[][] {
  return (win ? ['exec'] : ['exec', 'sh']).map((how) => {
    const d = join(dir, how)
    rmSync(d, { recursive: true, force: true })
    mkdirSync(d)
    for (const [f, t] of Object.entries(start)) writeFileSync(join(d, f), t)
    if (how === 'exec') exec(input, ...execArgs(d))
    else sh(input, shCmd(d))
    return files.map((f) => read(join(d, f)) ?? '(none)')
  })
}
const same = (runs: string[][], want: string[]): void => {
  for (const r of runs) assert.deepEqual(r, want)
}

const payload = JSON.stringify({ session_id: 's1', hook_event_name: 'Stop', text: 'two\nlines' })

test('keep: the payload is kept whole and the status written', () => {
  same(
    both({ s: 'working' }, payload, (d) => ['keep', join(d, 'k.json'), join(d, 's'), 'waiting'], (d) => keepHookCommand(join(d, 'k.json'), join(d, 's'), 'waiting'), ['k.json', 's', 'k.json.tmp']),
    [payload, 'waiting', '(none)']
  )
})

test("call: Claude's own call works; a subagent's call only ends an attention", () => {
  const sub = JSON.stringify({ session_id: 's1', agent_id: 'a1', agent_type: 'general-purpose' })
  same(both({ s: 'waiting' }, payload, (d) => ['call', join(d, 's')], (d) => callHookCommand(join(d, 's')), ['s']), ['working'])
  same(both({ s: 'waiting' }, sub, (d) => ['call', join(d, 's')], (d) => callHookCommand(join(d, 's')), ['s']), ['waiting'])
  same(both({ s: 'attention' }, sub, (d) => ['call', join(d, 's')], (d) => callHookCommand(join(d, 's')), ['s']), ['working'])
})

test('notify: the idle reminder is waiting, anything else needs me', () => {
  const notifyCmd = (d: string): string => {
    const f = join(d, 's')
    return `if grep -qi 'waiting for your input'; then printf waiting > '${f}'; else printf attention > '${f}'; fi`
  }
  same(both({}, '{"message":"Claude is Waiting for your input"}', (d) => ['notify', join(d, 's')], notifyCmd, ['s']), ['waiting'])
  same(both({}, '{"message":"Claude needs your permission to use Bash"}', (d) => ['notify', join(d, 's')], notifyCmd, ['s']), ['attention'])
})

test('task: one line per call, line breaks in the payload dropped', () => {
  same(
    both({ t: '{"a":1}\n' }, '{"b":\n2}\n', (d) => ['task', join(d, 't')], (d) => `{ tr -d '\\n'; echo; } >> '${join(d, 't')}'`, ['t']),
    ['{"a":1}\n{"b":2}\n']
  )
})

test("line: the copy is kept and the user's own status line gets the same JSON", () => {
  const line = join(dir, 'x.line.json')
  const cfg = join(dir, 'x.statusline.json')
  writeFileSync(cfg, JSON.stringify({ line, own: null }))
  assert.equal(exec(payload, 'line', cfg), '')
  assert.equal(read(line), payload)
  writeFileSync(cfg, JSON.stringify({ line, own: `node -e "process.stdin.on('data', (d) => process.stdout.write('own:' + JSON.parse(d).session_id))"` }))
  assert.equal(exec(payload, 'line', cfg), 'own:s1')
})

test('line command: forward slashes and quotes; node by name when its path has a space', () => {
  assert.equal(lineCommand('C:\\Users\\Ann Lee\\larp\\x.json', 'C:\\nodejs\\node.exe').replace(/"[^"]*status-hook.mts"/, '"H"'), 'C:/nodejs/node.exe --no-warnings "H" line "C:/Users/Ann Lee/larp/x.json"')
  assert.match(lineCommand('/s/x.json', 'C:\\Program Files\\nodejs\\node.exe'), /^node --no-warnings "/)
})

const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe'
for (const [shell, args] of [
  ['Git Bash', (c: string) => [gitBash, ['-c', c]]],
  ['PowerShell', (c: string) => ['powershell.exe', ['-NoProfile', '-Command', c]]]
] as const)
  test(`Windows: the status line command runs in ${shell}`, { skip: (!win || (shell === 'Git Bash' && !existsSync(gitBash))) && `needs Windows${win ? ' with Git Bash' : ''}` }, () => {
    // The runner's node by its path, and one whose folder has a space (called by name).
    for (const node of [process.execPath, 'C:\\Program Files\\nodejs\\node.exe']) {
      const line = join(dir, `${shell}.line.json`)
      const cfg = join(dir, `${shell}.statusline.json`)
      rmSync(line, { force: true })
      writeFileSync(cfg, JSON.stringify({ line, own: null }))
      const [cmd, argv] = args(lineCommand(cfg, node))
      execFileSync(cmd, argv, { input: payload })
      assert.equal(read(line), payload, node)
    }
  })
