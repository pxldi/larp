// Automatic session titles: the pure parts (prompt, arguments, the CLI's answer, precedence), then the daemon with a
// fake claude that answers the title call: the title lands, a rename before the answer wins, and a failing or slow
// CLI leaves the fallback.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { Session } from '../shared/protocol.ts'
import {
  cleanTitle,
  mayTitle,
  nameFrom,
  parseTitleOutput,
  TITLE_INPUT_MAX,
  TITLE_MAX,
  titleArgs,
  titleInput,
  wantsTitle
} from '../shared/auto-title.mts'
import { signedInDir, titleEnv } from '../daemon/auto-title.mts'
import { rmTmp } from './rm-tmp.mts'

// The title call starts the CLI as one program, so its fake has to be one; this one is a sh script.
const LINUX_ONLY = { skip: process.platform === 'win32' && 'needs a sh fake CLI' }

const { Sessions, STATE } = await import('../daemon/sessions.mts')
const { transcriptPath } = await import('../daemon/transcript.mts')
assert.ok(STATE.startsWith(tmp), `state dir ${STATE} is outside the test folder`)

test('the message goes in between markers, cut at 2,000 characters', () => {
  assert.equal(titleInput('  fix the login  '), 'Title for this message:\n<message>\nfix the login\n</message>')
  const long = titleInput('x'.repeat(5000))
  assert.ok(long.includes(`${'x'.repeat(TITLE_INPUT_MAX)}…\n</message>`))
  assert.ok(!long.includes('x'.repeat(TITLE_INPUT_MAX + 1)))
})

test('the CLI runs on haiku in print mode with no tools, no MCP servers, no settings and nothing saved', () => {
  const a = titleArgs()
  const after = (flag: string) => a[a.indexOf(flag) + 1]
  assert.equal(a[0], '-p')
  assert.equal(after('--model'), 'haiku')
  assert.equal(after('--output-format'), 'json')
  assert.equal(after('--tools'), '')
  assert.equal(after('--setting-sources'), '')
  for (const f of ['--no-session-persistence', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--system-prompt']) assert.ok(a.includes(f), f)
  assert.ok(!a.includes('--mcp-config'), "LARP's own MCP server stays out")
  assert.ok(!a.includes('--settings') && !a.includes('--append-system-prompt'))
  assert.ok(!a.includes('--'), 'the message comes on stdin, not as an argument')
})

test("the CLI's JSON answer: text, cost and model; an error or garbage gives null", () => {
  const out = parseTitleOutput(
    JSON.stringify({
      type: 'result',
      is_error: false,
      result: 'Dashboard-Farben anpassen',
      total_cost_usd: 0.0001606,
      usage: { input_tokens: 2, cache_creation_input_tokens: 737, output_tokens: 26 },
      modelUsage: { 'claude-haiku-5-5': { costUSD: 0.0001606 } }
    })
  )
  assert.deepEqual(out, {
    text: 'Dashboard-Farben anpassen',
    usd: 0.0001606,
    usage: { input_tokens: 2, cache_creation_input_tokens: 737, output_tokens: 26 },
    model: 'claude-haiku-5-5'
  })
  assert.equal(parseTitleOutput(JSON.stringify({ type: 'result', is_error: true, result: 'Not logged in' })), null)
  assert.equal(parseTitleOutput('Not logged in · Please run /login'), null)
  assert.equal(parseTitleOutput(''), null)
})

test('a title is one line without quotes, labels, markdown or trailing punctuation, at most 40 characters', () => {
  assert.equal(cleanTitle('"Fix the login flow."'), 'Fix the login flow')
  assert.equal(cleanTitle('„Login reparieren“'), 'Login reparieren')
  assert.equal(cleanTitle('Title: **Fix the login**'), 'Fix the login')
  assert.equal(cleanTitle('\n\n  Fix   the\tlogin  \nSecond line'), 'Fix the login')
  assert.equal(cleanTitle('# Refactor auth module!!'), 'Refactor auth module')
  // Haiku's real answer, twice: 48 characters. The cut keeps a whole phrase.
  assert.equal(cleanTitle('Dashboard-Farben anpassen, CSV-Export reparieren'), 'Dashboard-Farben anpassen')
  assert.equal(cleanTitle('Refactor the payment retry logic for idempotency'), 'Refactor the payment retry logic for')
  assert.equal(cleanTitle('Exactly forty characters in this title x'), 'Exactly forty characters in this title x')
  const long = cleanTitle('Supercalifragilisticexpialidocious-and-more-and-more-words')!
  assert.ok(long.length <= TITLE_MAX)
  for (const t of ['A title that is far too long for the sidebar row of LARP', 'x'.repeat(100)]) assert.ok(cleanTitle(t)!.length <= TITLE_MAX)
  assert.equal(cleanTitle('   \n  '), null)
  assert.equal(cleanTitle('""'), null)
  assert.equal(cleanTitle('...'), null)
})

test('precedence: a name the user or a lead gave and a ticket key stay; the fallback may be replaced while it is unchanged', () => {
  assert.equal(nameFrom({ name: 'My name' }), 'user')
  assert.equal(nameFrom({ name: 'Fix the login', autoName: true }), 'fallback', 'the app named it after the prompt')
  assert.equal(nameFrom({ key: 'ACME-12' }), 'user')
  assert.equal(nameFrom({ name: 'Helper A', key: 'ACME-12' }), 'user')
  assert.equal(nameFrom({}), 'fallback')
  assert.equal(nameFrom({ name: '  ' }), 'fallback')
  assert.equal(mayTitle({ name: 'Kannst du bei dem Das…', nameFrom: 'fallback' }, 'Kannst du bei dem Das…'), true)
  assert.equal(mayTitle({ name: 'Renamed', nameFrom: 'user' }, 'Kannst du bei dem Das…'), false, 'renamed while the title was on its way')
  assert.equal(mayTitle({ name: 'Other', nameFrom: 'fallback' }, 'Kannst du'), false)
  assert.equal(mayTitle({ name: 'Old', nameFrom: undefined }, 'Old'), false, 'a session from before keeps its name')
  assert.equal(wantsTitle({ nameFrom: 'fallback' }, 'fix the login'), true)
  assert.equal(wantsTitle({ nameFrom: 'fallback', titleAsked: '2026-12-10T10:00:00Z' }, 'fix the login'), false, 'once per session')
  assert.equal(wantsTitle({ nameFrom: 'user' }, 'fix the login'), false)
  assert.equal(wantsTitle({}, 'fix the login'), false)
  assert.equal(wantsTitle({ nameFrom: 'fallback' }, '  '), false)
  assert.equal(wantsTitle({ nameFrom: 'fallback' }, '/compact'), false, 'a lone command says nothing to title')
  assert.equal(wantsTitle({ nameFrom: 'fallback' }, '/review the auth change'), true)
  assert.equal(wantsTitle({ nameFrom: 'fallback', archived: true }, 'fix it'), false)
})

test("the title call's environment: the account's config dir and nothing of the daemon's Claude, LARP or Electron variables", () => {
  const env = titleEnv({ PATH: '/bin', HOME: '/h', CLAUDECODE: '1', CLAUDE_CONFIG_DIR: '/x', ANTHROPIC_API_KEY: 'k', LARP_SOCKET: '/s', LARP_SESSION: 'id', ELECTRON_RUN_AS_NODE: '1' }, '/h/.claude-work')
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h', CLAUDE_CONFIG_DIR: '/h/.claude-work' })
  assert.equal(titleEnv({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/x' }, null).CLAUDE_CONFIG_DIR, undefined, '~/.claude runs without the variable')
})

test('an agy session asks with the first signed-in Claude account, or not at all', () => {
  const home = join(tmp, 'home-signed')
  mkdirSync(join(home, '.claude'), { recursive: true })
  mkdirSync(join(home, '.claude-work'), { recursive: true })
  const acc = (id: string, configDir: string): Account => ({ id, name: id, provider: 'claude', configDir })
  const list = [acc('default', '~/.claude'), acc('work', '~/.claude-work')]
  assert.equal(signedInDir(list, home), undefined, 'nobody signed in: no title')
  writeFileSync(join(home, '.claude-work', '.credentials.json'), '{}')
  assert.equal(signedInDir(list, home), join(home, '.claude-work'))
  writeFileSync(join(home, '.claude', '.credentials.json'), '{}')
  assert.equal(signedInDir(list, home), null, '~/.claude is the default login (no CLAUDE_CONFIG_DIR)')
})

// ---- The daemon with a fake claude --------------------------------------------------------------------------

const ctl = join(tmp, 'title-ctl')
mkdirSync(ctl, { recursive: true })
// The fake: a session when started as one, the title call with -p. Each title call leaves its stdin, arguments and
// config dir in ctl/; `mode` says how it answers: ok, fail, slow (never), gate (once ctl/gate exists).
const fake = join(tmp, 'claude')
writeFileSync(
  fake,
  `#!/bin/sh
C='${ctl}'
if [ "$1" = "-p" ]; then
  n=$(ls "$C" | grep -c '^call\\..*\\.in$')
  cat > "$C/call.$n.in"
  printf '%s\\n' "$@" > "$C/call.$n.args"
  echo "\${CLAUDE_CONFIG_DIR:-unset} \${LARP_SESSION:-none}" > "$C/call.$n.env"
  case "$(cat "$C/mode")" in
    fail) echo 'Not logged in'; exit 1 ;;
    slow) exec sleep 30 ;;
    gate) while [ ! -e "$C/gate" ]; do sleep 0.05; done ;;
  esac
  printf '{"type":"result","is_error":false,"result":"%s","total_cost_usd":0.0001}' "$(cat "$C/answer")"
  touch "$C/call.$n.done"
  exit 0
fi
trap 'exit 0' HUP TERM
while :; do sleep 0.05; done
`
)
chmodSync(fake, 0o755)
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
let titlesOn = true
const sessions = new Sessions(
  {
    claude: fake,
    remoteControl: false,
    args: [],
    autoCompactWindow: 250_000,
    model: 'opus',
    effort: 'medium',
    accounts: async () => [account],
    git: { branch: async () => null, pr: async () => null },
    settleMs: 0,
    autoTitles: async () => titlesOn,
    titleTimeoutMs: 4000
  },
  () => {}
)
before(() => sessions.load())
after(() => {
  return rmTmp(tmp, [sessions.stopAll()])
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, ok: () => boolean, ms = 6000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (ok()) return
  throw new Error(`timed out: ${what}`)
}
const calls = () => readdirSync(ctl).filter((f) => /^call\.\d+\.in$/.test(f)).length
function mode(m: 'ok' | 'fail' | 'slow' | 'gate', answer = ''): void {
  rmSync(join(ctl, 'gate'), { force: true })
  writeFileSync(join(ctl, 'mode'), m)
  writeFileSync(join(ctl, 'answer'), answer)
}
const PROMPT = 'Kannst du bei dem Dashboard die Farben an das neue Design anpassen und danach den CSV-Export reparieren?'

test('daemon: after the first message the session gets the title, once, with its account and without the MCP server', LINUX_ONLY, async () => {
  mode('ok', '\\"Dashboard-Farben anpassen.\\"')
  const before = calls()
  const s = await sessions.start({ dir: repo, prompt: PROMPT })
  assert.equal(s.nameFrom, 'fallback')
  assert.match(s.name, /^Kannst du bei dem Dashboard die Farben an das/)
  await until('the title', () => s.name === 'Dashboard-Farben anpassen')
  assert.equal(s.nameFrom, 'auto')
  assert.ok(s.titleAsked)
  const n = before
  assert.ok(readFileSync(join(ctl, `call.${n}.in`), 'utf8').includes(PROMPT))
  const args = readFileSync(join(ctl, `call.${n}.args`), 'utf8').split('\n')
  assert.ok(args.includes('haiku') && !args.includes('--mcp-config'))
  assert.equal(readFileSync(join(ctl, `call.${n}.env`), 'utf8').trim(), `${account.configDir} none`, 'the account, no LARP_SESSION')
  // The transcript's copy of the same first message asks for nothing more.
  const file = transcriptPath(s.dir, s.id, s.configDir)
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${JSON.stringify({ type: 'user', uuid: 'u1', timestamp: new Date().toISOString(), message: { role: 'user', content: PROMPT } })}\n`)
  await sleep(600)
  assert.equal(calls(), before + 1, 'one call per session')
  // A rename later is the user's again.
  sessions.rename(s, 'Mein Dashboard', undefined)
  assert.equal(s.nameFrom, 'user')
})

test('daemon: a message typed into a session started without one is the first message', LINUX_ONLY, async () => {
  mode('ok', 'Login reparieren')
  const s = await sessions.start({ dir: repo })
  assert.equal(s.name, 'repo')
  assert.equal(s.nameFrom, 'fallback')
  await sleep(300)
  assert.equal(s.titleAsked ?? null, null, 'nothing to title yet')
  const file = transcriptPath(s.dir, s.id, s.configDir)
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${JSON.stringify({ type: 'user', uuid: 'u1', timestamp: new Date().toISOString(), message: { role: 'user', content: 'Der Login bricht nach dem Update ab, bitte reparieren' } })}\n`)
  await until('the title', () => s.name === 'Login reparieren')
  assert.equal(s.nameFrom, 'auto')
})

test('daemon: a rename while the title is on its way wins', LINUX_ONLY, async () => {
  mode('gate', 'Too late')
  const n = calls()
  const s = await sessions.start({ dir: repo, prompt: 'Refactor the payment module so retries are idempotent' })
  await until('the title call', () => calls() === n + 1)
  sessions.rename(s, 'Payments', undefined)
  writeFileSync(join(ctl, 'gate'), '')
  await until('the answer', () => existsSync(join(ctl, `call.${n}.done`)))
  await sleep(300)
  assert.equal(s.name, 'Payments')
  assert.equal(s.nameFrom, 'user')
})

test('daemon: a failing or slow CLI leaves the fallback, silently', LINUX_ONLY, async () => {
  mode('fail')
  const a = await sessions.start({ dir: repo, prompt: 'Write the release notes for the next version' })
  await until('the call', () => !!a.titleAsked)
  await sleep(500)
  assert.equal(a.name, 'Write the release notes for the next version')
  assert.equal(a.nameFrom, 'fallback')
  mode('slow')
  const t0 = Date.now()
  const b = await sessions.start({ dir: repo, prompt: 'Find out why the nightly build got slower' })
  await sleep(4600)
  assert.ok(Date.now() - t0 >= 4000)
  assert.equal(b.name, 'Find out why the nightly build got slower')
  assert.equal(b.nameFrom, 'fallback')
})

test("daemon: a name the user gave, a ticket key and the setting off ask for no title", LINUX_ONLY, async () => {
  mode('ok', 'Should not show')
  const n = calls()
  const named = await sessions.start({ dir: repo, name: 'My own name', prompt: 'Fix the flaky upload test' })
  const keyed = await sessions.start({ dir: repo, key: 'ACME-12', prompt: '/ticket ACME-12' })
  titlesOn = false
  const off = await sessions.start({ dir: repo, prompt: 'Update the dependencies' })
  await sleep(600)
  titlesOn = true
  assert.equal(calls(), n, 'no call')
  assert.equal(named.nameFrom, 'user')
  assert.equal(keyed.nameFrom, 'user')
  assert.equal(off.name, 'Update the dependencies')
  // The app's fallback name for a prompt held back for pictures may be replaced.
  const pic = await sessions.start({ dir: repo, name: 'Make the header look like this', autoName: true })
  assert.equal(pic.nameFrom, 'fallback')
})

// Renames a session the skipped daemon tests above started.
test('daemon: rename_session renames the session itself and keeps it from an automatic title', LINUX_ONLY, () => {
  const s = sessions.list().find((x) => x.nameFrom === 'fallback' && !x.titleAsked) as Session
  assert.ok(s)
  sessions.renameBy(s, '  Header redesign  ')
  assert.equal(s.name, 'Header redesign')
  assert.equal(s.nameFrom, 'user')
  assert.throws(() => sessions.renameBy(s, '   '), /name missing/)
})
