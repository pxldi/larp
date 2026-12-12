// A fake agent CLI for the daemon tests, started as `node fake-cli.mjs <spec.json> <the CLI's arguments>`. Plain
// JavaScript and Node only, so the same fake runs under a Linux pty and Windows ConPTY (no sh, stty or cat).
// What it does comes from the spec that test/fake-cli.mts writes; file names in it may use $NAME, ${NAME} and
// ${NAME-default} from the environment.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const args = process.argv.slice(3)
const expand = (s) =>
  s
    .replace(/\$\*/g, args.join(' '))
    .replace(/\$\{(\w+)-([^}]*)\}/g, (_, k, d) => process.env[k] ?? d)
    .replace(/\$\{(\w+)\}|\$(\w+)/g, (_, a, b) => process.env[a ?? b] ?? '')

if (spec.argv) writeFileSync(expand(spec.argv), args.map((a) => `${a}\n`).join(''))
if (spec.argsLine) appendFileSync(expand(spec.argsLine), `${args.join(' ')}\n`)
if (spec.log) appendFileSync(expand(spec.log.file), `${expand(spec.log.line)}\n`)
// A write to a Windows console is asynchronous: exit once it is out.
const end = (out, code) => process.stdout.write(out, () => process.exit(code))
if (spec.failIf && args.join(' ').includes(spec.failIf.has)) end(spec.failIf.out, spec.failIf.code)
else run()

function run() {
  if (process.stdin.isTTY) process.stdin.setRawMode(true)
  const input = spec.input ? expand(spec.input) : null
  process.stdin.on('data', (d) => {
    if (input) appendFileSync(input, d)
  })
  // `exec cat` in the sh fakes: the CLI ends when its terminal does.
  if (!spec.stay) process.stdin.on('end', () => process.exit(0))
  const show = spec.show ? expand(spec.show) : null
  const die = spec.dieWhen ? expand(spec.dieWhen.file) : null
  const timer = setInterval(() => {
    if (show && existsSync(show)) {
      process.stdout.write(readFileSync(show))
      rmSync(show, { force: true })
    }
    if (die && existsSync(die)) {
      clearInterval(timer)
      end(spec.dieWhen.out, spec.dieWhen.code)
    }
  }, 50)
  // A CLI that takes its time to exit after a hangup, as Claude Code does.
  if (spec.hangup != null) for (const sig of ['SIGHUP', 'SIGTERM']) process.on(sig, () => setTimeout(() => process.exit(0), spec.hangup))
}
