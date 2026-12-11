// The manager's Auto level, its pure parts (shared/manager-auto.mts): the level and its switches, the verbs the
// manager may ask for and the ones it never gets, texts that would make a session merge or push, which prompts may be
// answered (recorded screens), the caps from the log, the budget and what Auto starts or cleans up.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { readScreen, type Prompt } from '../shared/screen.mts'
import { promptKind } from '../shared/prompt-kind.mts'
import {
  answerable,
  askId,
  AUTO_DEFAULTS,
  capRefusal,
  choiceOf,
  cleanupDue,
  endsOnQuestion,
  fallbackToday,
  levelLine,
  localDay,
  managerVerb,
  outsideText,
  overBudget,
  parseAuto,
  parseAutoState,
  patchAuto,
  startsDue
} from '../shared/manager-auto.mts'
import { archiveDue, MANAGER_DEFAULTS, nudgeDue, parseManagerConfig, patchManagerConfig } from '../shared/manager.mts'
import type { Session } from '../shared/protocol.ts'

const FIX = join(import.meta.dirname, 'fixtures')
const cc = (name: string): Prompt => {
  const p = readScreen(JSON.parse(readFileSync(join(FIX, `${name}.json`), 'utf8'))).prompt
  assert.ok(p, name)
  return p
}
const facts = (p: Prompt) => ({ title: p.title, question: p.question, kind: p.cut ? ('permission' as const) : promptKind(p), multi: p.multi, options: p.choices.map((c) => c.label) })

test('the level is Suggest by default; picking Auto turns every switch on, and bad values are refused', () => {
  const c = parseManagerConfig({})
  assert.equal(c.level, 'suggest')
  assert.deepEqual(c.auto, AUTO_DEFAULTS)
  const on = patchManagerConfig(c, { level: 'auto' })
  assert.equal(on.level, 'auto')
  assert.deepEqual([on.auto.start, on.auto.nudge, on.auto.cleanup, on.auto.limits], [true, true, true, true])
  // Single switches off after, and picking Auto again (already Auto) keeps them so.
  const some = patchManagerConfig(on, { auto: { cleanup: false } })
  assert.equal(patchManagerConfig(some, { level: 'auto' }).auto.cleanup, false)
  assert.throws(() => patchManagerConfig(c, { level: 'yolo' }), /observe, suggest or auto/)
  assert.throws(() => patchManagerConfig(c, { auto: { merge: true } }), /no setting merge/)
  assert.throws(() => patchManagerConfig(c, { auto: { perHour: 0 } }), /1 to 100/)
  assert.throws(() => patchManagerConfig(c, { auto: { budgetUsd: 0 } }), /0.01/)
  assert.equal(patchAuto({ level: 'suggest', auto: AUTO_DEFAULTS }, { auto: { budgetUsd: 2.345 } }).auto.budgetUsd, 2.35)
  // A config.json written by hand with junk keeps the defaults.
  assert.deepEqual(parseAuto({ start: 'yes', perHour: -3, column: 7 }), AUTO_DEFAULTS)
  assert.equal(MANAGER_DEFAULTS.level, 'suggest')
})

test('the manager asks for answer, nudge or pause; merge, push, comments, the soul and settings are refused by name', () => {
  for (const v of ['answer', 'nudge', 'pause', ' Answer ']) assert.ok('verb' in managerVerb(v), v)
  const why = (v: string): string => {
    const r = managerVerb(v)
    assert.ok('refused' in r, v)
    return r.refused
  }
  assert.match(why('merge'), /merging/)
  assert.match(why('squash-merge'), /merging/)
  assert.match(why('push'), /pushing/)
  assert.match(why('force-push'), /pushing/)
  assert.match(why('delete-branch'), /deleting/)
  assert.match(why('rm'), /deleting/)
  assert.match(why('comment'), /outside LARP/)
  assert.match(why('pr-comment'), /outside LARP/)
  assert.match(why('email'), /outside LARP/)
  assert.match(why('soul'), /soul or LARP settings/)
  assert.match(why('settings'), /soul or LARP settings/)
  assert.match(why('unpause'), /soul or LARP settings/)
  assert.match(why('approve'), /permission prompts/)
  assert.match(why('trust'), /permission prompts/)
  assert.match(why('dance'), /no such action/)
  assert.match(why(''), /no such action/)
})

test('a text that would make a session merge, push, delete or write outside LARP is refused', () => {
  assert.equal(outsideText('Use the total, not each line.'), null)
  assert.equal(outsideText('Keep going with the tests; say what blocks you.'), null)
  assert.equal(outsideText('Yes, round only the total.'), null)
  assert.equal(outsideText('Merge it when CI is green'), 'merging')
  assert.equal(outsideText('gh pr merge 12 --squash'), 'merging')
  assert.equal(outsideText('git push origin HEAD'), 'pushing or publishing')
  assert.equal(outsideText('Push now?'), 'pushing or publishing')
  assert.equal(outsideText('git push --force-with-lease'), 'pushing or publishing')
  assert.equal(outsideText('npm publish'), 'pushing or publishing')
  assert.equal(outsideText('Delete the old branch'), 'deleting branches or files')
  assert.equal(outsideText('rm -rf build'), 'deleting branches or files')
  assert.equal(outsideText('git branch -D fix/x'), 'deleting branches or files')
  assert.equal(outsideText('Post a comment on the PR saying it is ready'), 'sending anything outside LARP')
  assert.equal(outsideText('gh pr comment 12 --body done'), 'sending anything outside LARP')
  assert.equal(outsideText('Send the user an email'), 'sending anything outside LARP')
  assert.equal(outsideText('Add this to soul.md'), 'changing its soul or LARP settings')
  assert.equal(outsideText('edit ~/.config/larp/config.json'), 'changing its soul or LARP settings')
})

test('only a Claude Code question with one answer may be answered: permissions, plans, folder trust never', () => {
  assert.equal(answerable(facts(cc('cc345-ask')), 'claude'), null)
  assert.equal(answerable(facts(cc('question')), undefined), null)
  assert.match(answerable(facts(cc('cc345-bash')), 'claude')!, /permission prompt/)
  assert.match(answerable(facts(cc('cc345-write')), 'claude')!, /permission prompt/)
  assert.match(answerable(facts(cc('bash-permission')), 'claude')!, /permission prompt/)
  assert.match(answerable(facts(cc('cc345-plan')), 'claude')!, /plan prompt/)
  assert.match(answerable(facts(cc('cc345-plan-exit')), 'claude')!, /plan prompt/)
  assert.match(answerable(facts(cc('cc345-trust')), 'claude')!, /trust prompt/)
  assert.match(answerable(facts(cc('trust')), 'claude')!, /trust prompt/)
  // A prompt cut at the top is never taken for a question; several answers and other CLIs go to a card.
  assert.match(answerable(facts(cc('long-bash-80')), 'claude')!, /permission/)
  assert.match(answerable(facts(cc('cc345-multi')), 'claude')!, /several answers/)
  assert.match(answerable(facts(cc('cc345-ask')), 'agy')!, /only Claude Code/)
  assert.match(answerable(null, 'claude')!, /no prompt/)
  // A missing kind counts as a permission.
  assert.match(answerable({ title: 'x', question: 'y?' }, 'claude')!, /permission/)
})

test('the ask id follows the question on screen, and a choice is found by number or label', () => {
  const p = cc('cc345-ask-recommended')
  const id = askId(facts(p))
  assert.equal(id, askId(facts(cc('cc345-ask-recommended'))))
  assert.notEqual(id, askId(facts(cc('cc345-ask'))))
  assert.equal(id.length, 6)
  assert.equal(choiceOf(p.choices, 'Blue')?.i, 0)
  assert.equal(choiceOf(p.choices, 'blue (recommended)')?.i, 0)
  assert.equal(choiceOf(p.choices, '2')?.i, 1)
  assert.equal(choiceOf(p.choices, 'Purple'), null)
  // "Type something" is never picked by name: a typed answer goes there.
  const other = p.choices.find((c) => c.other)
  if (other) assert.equal(choiceOf(p.choices, other.label), null)
})

test('a turn that ends on a question', () => {
  assert.ok(endsOnQuestion('I fixed the rounding. Should I round each line or only the total?'))
  assert.ok(endsOnQuestion('Two ways:\n1. A\n2. B\nWhich one do you want?\n\n(I lean to A.)'))
  assert.ok(!endsOnQuestion('Done. All tests pass.'))
  assert.ok(!endsOnQuestion(''))
  assert.ok(!endsOnQuestion(null))
})

const at = (ms: number): string => new Date(ms).toISOString()

test('the caps count Auto actions from the log; refusals, notes and resumes do not count', () => {
  const now = new Date(2026, 11, 11, 15, 0).getTime()
  const cfg = { perHour: 3, startsPerDay: 2 }
  const log = [
    { at: at(now - 10 * 60_000), rule: 'autoNudge', auto: true },
    { at: at(now - 20 * 60_000), rule: 'autoAnswer', auto: true },
    { at: at(now - 5 * 60_000), rule: 'autoRefused', auto: true, refused: true },
    { at: at(now - 5 * 60_000), rule: 'autoResume', auto: true },
    { at: at(now - 5 * 60_000), rule: 'archiveMerged' },
    { at: at(now - 2 * 3_600_000), rule: 'autoStart', auto: true }
  ]
  assert.equal(capRefusal('nudge', log, now, cfg), null)
  const full = [...log, { at: at(now - 1000), rule: 'autoCleanup', auto: true }]
  assert.match(capRefusal('nudge', full, now, cfg)!, /hourly cap: 3 of 3/)
  // An hour later the first ones are out of the window.
  assert.equal(capRefusal('nudge', full, now + 3_600_000, cfg), null)
  // Starts: one earlier today, one more is allowed; two is the cap.
  assert.equal(capRefusal('start', log, now, cfg), null)
  assert.match(capRefusal('start', [...log, { at: at(now - 3 * 3_600_000), rule: 'autoStart', auto: true }], now, cfg)!, /daily cap: 2 of 2/)
})

test('the budget: over it falls back to Suggest for that day only', () => {
  assert.ok(overBudget(5, 5))
  assert.ok(!overBudget(4.99, 5))
  const now = new Date(2026, 11, 11, 15, 0).getTime()
  const st = parseAutoState({ paused: false, fallback: { day: localDay(now), usd: 5.1, budget: 5 }, held: [] })
  assert.ok(fallbackToday(st, now))
  assert.equal(fallbackToday(st, now + 86_400_000), null)
  assert.match(levelLine('auto', { ...AUTO_DEFAULTS, nudge: true }, { paused: false, fallback: true }), /back to Suggest for today/)
  assert.match(levelLine('auto', { ...AUTO_DEFAULTS, nudge: true }, { paused: true, fallback: false }), /paused/)
  assert.match(levelLine('auto', { ...AUTO_DEFAULTS, nudge: true, limits: true }, { paused: false, fallback: false }), /act \(answer, nudge, pause\)/)
  assert.match(levelLine('observe', AUTO_DEFAULTS, { paused: false, fallback: false }), /do not propose/)
  // A broken state file is the default state, not paused.
  assert.deepEqual(parseAutoState('junk'), { paused: false, pausedAt: null, fallback: null, held: [] })
})

const sess = (o: Partial<Session>): Session => ({ id: 's1', key: null, name: 'Fix cart', dir: '/x', prompt: null, createdAt: at(0), status: 'waiting', statusAt: null, running: true, remote: null, ...o }) as Session

test('clean-up: idle sessions with a merged or closed PR, once; the mark is shared with the archive rule', () => {
  const merged = sess({ pr: { number: 12, url: 'u', state: 'merged' } })
  assert.equal(cleanupDue(merged, new Set()), 'autoCleanup:s1')
  assert.equal(cleanupDue(sess({ pr: { number: 12, url: 'u', state: 'closed' } }), new Set()), 'autoCleanup:s1')
  assert.equal(cleanupDue(sess({ pr: { number: 12, url: 'u', state: 'open' } }), new Set()), null)
  assert.equal(cleanupDue({ ...merged, status: 'working' }, new Set()), null)
  assert.equal(cleanupDue({ ...merged, ask: { title: 'Bash', question: null, detail: null } }, new Set()), null)
  assert.equal(cleanupDue({ ...merged, parent: 'lead' }, new Set()), null)
  assert.equal(cleanupDue({ ...merged, manager: true }, new Set()), null)
  // After an Undo of either, neither archives it again.
  assert.equal(cleanupDue(merged, new Set(['archiveMerged:s1'])), null)
  assert.equal(archiveDue(merged, new Set(['autoCleanup:s1'])), null)
  const stuck = sess({ stuck: { k: 'quiet', text: 'quiet', since: at(5) } })
  assert.equal(nudgeDue(stuck, new Set([`autoNudge:s1:${at(5)}`])), null)
})

test('starts: tickets in the column without a session, never twice, within the room left', () => {
  const t = (key: string, column = 'Ready for agent') => ({ tracker: 'demo', key, summary: `${key} summary`, column })
  const present = [t('ACME-1'), t('ACME-2', 'Backlog'), t('ACME-3'), t('ACME-4'), t('ACME-5')]
  const sessions = [{ key: 'ACME-3' }]
  const marks = new Set(['autoStart:ACME-4'])
  assert.deepEqual(startsDue(present, 'ready for AGENT ', sessions, marks, new Set(), 5).map((x) => x.key), ['ACME-1', 'ACME-5'])
  assert.deepEqual(startsDue(present, 'Ready for agent', sessions, marks, new Set(['ACME-1']), 5).map((x) => x.key), ['ACME-5'])
  assert.deepEqual(startsDue(present, 'Ready for agent', sessions, marks, new Set(), 1).map((x) => x.key), ['ACME-1'])
  assert.deepEqual(startsDue(present, 'Ready for agent', sessions, marks, new Set(), 0), [])
  assert.deepEqual(startsDue(present, '', sessions, marks, new Set(), 5), [])
  assert.deepEqual(startsDue(present, 'Ready for agent', sessions, new Set(['ticketStart:ACME-1']), new Set(), 5).map((x) => x.key), ['ACME-4', 'ACME-5'])
})
