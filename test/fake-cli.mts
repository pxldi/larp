// Fake agent CLIs as `node test/fake-cli.mjs <spec>`: a test passes `command` as the CLI and `args` as the
// arguments that go first (the daemon's `args` option, config.json `args`).
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface FakeSpec {
  /** File that gets the arguments, one per line (written anew at each start). */
  argv?: string
  /** File that gets one line per start: the arguments joined by spaces. */
  argsLine?: string
  /** A line appended to a file at each start ($* is the arguments). */
  log?: { file: string; line: string }
  /** File that everything typed into the CLI is appended to. */
  input?: string
  /** File printed to the terminal, then removed, whenever it appears. */
  show?: string
  /** Prints `out` and exits with `code` at once when the arguments contain `has`. */
  failIf?: { has: string; out: string; code: number }
  /** Prints `out` and exits with `code` once `file` exists. */
  dieWhen?: { file: string; out: string; code: number }
  /** Exit this many ms after SIGHUP or SIGTERM instead of at once. */
  hangup?: number
  /** Keep running when the terminal's input ends. */
  stay?: boolean
}

export const FAKE_SCRIPT = join(import.meta.dirname, 'fake-cli.mjs')

/** Writes the spec into `dir` and returns how to start that fake. */
export function fakeCli(dir: string, spec: FakeSpec, name = 'claude'): { command: string; args: string[] } {
  const file = join(dir, `${name}.fake.json`)
  writeFileSync(file, JSON.stringify(spec))
  return { command: process.execPath, args: [FAKE_SCRIPT, file] }
}
