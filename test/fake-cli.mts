// A fake Claude Code the Agent SDK can start: pass `command` as the CLI and `useCustomClaudeExecutable: true` to
// Sessions, or `command` as `claude` in config.json. test/fake-cli.mjs says what it does with the spec.
import { appendFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export interface FakeSpec {
  /** File that gets the arguments, one per line (written anew at each start). */
  argv?: string
  /** File that gets one line per start: the arguments joined by spaces. */
  argsLine?: string
  /** A line appended to a file at each start ($* is the arguments). */
  log?: { file: string; line: string }
  /** File that the text of every user message is appended to. */
  input?: string
  /** File that gets every control request the SDK sends and its answers to the fake's, one JSON line each. */
  control?: string
  /** File of events to act out (see `act`), read and removed whenever it appears. */
  events?: string
  /** Prints `out` and exits with `code` at a message that starts with `has`. */
  failIf?: { has: string; out: string; code: number }
  /** Prints `out` and exits with `code` once `file` exists. */
  dieWhen?: { file: string; out: string; code: number }
  /** Exit this many ms after SIGHUP or SIGTERM instead of at once. */
  hangup?: number
}

/** A hook the CLI fires, a control request it makes (can_use_tool), or any message it prints. */
export type FakeEvent = { hook: string; payload: unknown } | { request: Record<string, unknown> } | { message: Record<string, unknown> }

/** Writes the fake into `dir` and returns how to start it. */
export function fakeCli(dir: string, spec: FakeSpec, name = 'claude'): { command: string; args: string[] } {
  const command = join(dir, `${name}.fake.mjs`)
  const script = pathToFileURL(join(import.meta.dirname, 'fake-cli.mjs')).href
  writeFileSync(command, `import { runFake } from ${JSON.stringify(script)}\nrunFake(${JSON.stringify(spec)})\n`)
  return { command, args: [] }
}

/** Makes a running fake act: `file` is its `events` file. Written aside first, so the fake never reads half of it. */
export function act(file: string, ...events: FakeEvent[]): void {
  appendFileSync(`${file}.new`, events.map((e) => `${JSON.stringify(e)}\n`).join(''))
  renameSync(`${file}.new`, file)
}
