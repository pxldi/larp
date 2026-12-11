// Comments on a session's diff: the pending review, the message Send review types (with my note, outdated
// lines tagged), where a comment shows after the working copy changed under it, and the outbox in main that holds
// a review while a prompt waits in the session (kept over a restart).
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { parseDiff } from '../shared/files.mts'
import {
  anchorOf,
  locate,
  parseReviewMessage,
  pendingOf,
  placeInView,
  type Review,
  type ReviewComment,
  reviewText,
  rowsOf
} from '../shared/review.mts'
import { ReviewOutbox, type OutboxSession } from '../shared/review-outbox.mts'
import { ReviewStore } from '../shared/review-store.mts'

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'larp-diff-comments-')))
after(() => rmSync(tmp, { recursive: true, force: true }))

const comment = (c: Partial<ReviewComment> & Pick<ReviewComment, 'n'>): ReviewComment => ({
  path: 'src/stock.ts',
  oldPath: null,
  side: 'new',
  start: 1,
  end: 1,
  lines: [{ kind: 'add', text: `line ${c.n}`, old: null, new: 1 }],
  before: [],
  after: [],
  at: { from: 'a'.repeat(40), to: null },
  body: `Comment ${c.n}.`,
  kind: 'issue',
  status: 'open',
  created: 1,
  updated: 1,
  sent: null,
  ...c
})

const review = (comments: ReviewComment[], extra: Partial<Review> = {}): Review => ({
  v: 1,
  id: 'rv-1a2b',
  session: 's1',
  vcs: 'git',
  root: '/x',
  range: { kind: 'worktree', from: 'a'.repeat(40), to: null, label: 'the working copy against main (aaaaaaa)' },
  head: 'b'.repeat(40),
  created: 1,
  updated: 1,
  next: comments.length + 1,
  comments,
  viewed: {},
  ...extra
})

describe('the pending review', () => {
  test('mine, open, not sent yet or marked Discuss further', () => {
    const r = review([
      comment({ n: 1 }),
      comment({ n: 2, sent: 5 }),
      comment({ n: 3, sent: 5, status: 'discuss' }),
      comment({ n: 4, status: 'resolved' }),
      comment({ n: 5, by: 'agent' }),
      comment({ n: 6, status: 'addressed', sent: 5 })
    ])
    assert.deepEqual(
      pendingOf(r).map((c) => c.n),
      [1, 3]
    )
    assert.equal(pendingOf(review([comment({ n: 1, sent: 2 })])).length, 0)
  })
})

describe('the message Send review types', () => {
  const r = review([
    comment({ n: 1, path: 'src/report.ts', start: 4, end: 4, lines: [{ kind: 'add', text: '  const lines = items.map(row)', old: null, new: 4 }], body: 'Name the separator once.' }),
    comment({ n: 2, start: 9, end: 10, lines: [{ kind: 'add', text: '  if (!item) return 0', old: null, new: 9 }, { kind: 'add', text: '  return item.count - item.reserved', old: null, new: 10 }], body: 'Clamp it at 0.' }),
    comment({ n: 3, start: 2, end: 2, body: 'Left out.' })
  ])

  test('file:line, the quoted lines and the comment, my note after the closing line', () => {
    const text = reviewText(r, [2, 1], { note: '  Looks good otherwise.  ' })!
    assert.match(text, /^Code review rv-1a2b of the working copy against main \(aaaaaaa\), 2 comments:\n\n\*\*R1\*\* src\/report\.ts:4 \(issue\)\n```typescript\n  const lines = items\.map\(row\)\n```\nName the separator once\./)
    assert.ok(text.includes('**R2** src/stock.ts:9–10 (issue)\n```typescript\n  if (!item) return 0\n  return item.count - item.reserved\n```\nClamp it at 0.'))
    assert.ok(!text.includes('**R3**'))
    assert.ok(text.endsWith('(R1, R2), or tell me per R number why you leave it as it is.\n\nLooks good otherwise.'))
    // The chat reads it back as one review with the note after it.
    const back = parseReviewMessage(text)!
    assert.deepEqual(
      back.comments.map((c) => [c.n, c.where, c.tag]),
      [
        [1, 'src/report.ts:4', null],
        [2, 'src/stock.ts:9–10', null]
      ]
    )
    assert.equal(back.after, 'Looks good otherwise.')
  })

  test('a review of one; no note, nothing after it', () => {
    const text = reviewText(r, [3])!
    assert.match(text, /, 1 comment:\n\n\*\*R3\*\* src\/stock\.ts:2 \(issue\)/)
    assert.equal(parseReviewMessage(text)!.after, '')
  })

  test('comments deleted while the review waited are left out; none left, no message', () => {
    const cut = { ...r, comments: r.comments.filter((c) => c.n !== 1) }
    assert.match(reviewText(cut, [1, 2])!, /, 1 comment:\n\n\*\*R2\*\*/)
    assert.equal(reviewText(cut, [1]), null)
  })

  test('moved lines are named at their new place, gone ones tagged outdated', () => {
    const text = reviewText(r, [1, 2], { now: { 1: { state: 'gone', start: 4, end: 4 }, 2: { state: 'moved', start: 12, end: 13 } } })!
    assert.ok(text.includes('**R1** src/report.ts:4 (issue, outdated)'))
    assert.ok(text.includes('**R2** src/stock.ts:12–13 (issue)'))
    const follow = reviewText(r, [1], { followUp: true, now: { 1: { state: 'gone', start: 4, end: 4 } } })!
    assert.ok(follow.includes('**R1** src/report.ts:4 (issue, new, outdated)'))
    assert.deepEqual(
      parseReviewMessage(follow)!.comments.map((c) => c.tag),
      ['new, outdated']
    )
  })
})

describe('a comment after the working copy changed under it', () => {
  const STOCK = ['export interface Item {', '  sku: string', '  count: number', '  reserved: number', '}', '', 'export function inStock(items: Item[], sku: string): number {', '  const item = items.find((i) => i.sku === sku)', '  if (!item) return 0', '  return item.count - item.reserved', '}']
  const diffOf = (lines: string[]): ReturnType<typeof parseDiff>[number] =>
    parseDiff(`diff --git a/src/stock.ts b/src/stock.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/stock.ts\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`)[0]
  const at = { from: 'a'.repeat(40), to: null }
  const made = diffOf(STOCK)
  // A comment on line 10, made in the working copy view.
  const c = { ...comment({ n: 1 }), ...anchorOf(made, rowsOf(made), 9, 9), at }

  test('in place: the diff it was made on still holds', () => {
    assert.deepEqual(placeInView(c, made, at, locate(c, STOCK.join('\n'), null), false), { first: 9, last: 9, state: 'here' })
  })

  test('lines added above it: it moves with its line', () => {
    const moved = ['// Stock counts.', '', ...STOCK]
    const cur = locate(c, moved.join('\n'), null)!
    assert.deepEqual(cur, { state: 'moved', start: 12, end: 12 })
    assert.deepEqual(placeInView(c, diffOf(moved), at, cur, false), { first: 11, last: 11, state: 'moved' })
  })

  test('its line taken out: outdated, so not placed in the diff', () => {
    const gone = STOCK.filter((l) => !l.includes('item.count - item.reserved'))
    const cur = locate(c, gone.join('\n'), null)!
    assert.equal(cur.state, 'gone')
    assert.equal(placeInView(c, diffOf(gone), at, cur, false), null)
  })

  test('a comment on a deleted file keeps its place without a current text', () => {
    const del = parseDiff(`diff --git a/src/old.ts b/src/old.ts\ndeleted file mode 100644\n--- a/src/old.ts\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-export const a = 1\n-export const b = 2\n`)[0]
    const d = { ...comment({ n: 2 }), ...anchorOf(del, rowsOf(del), 1, 1), at }
    assert.equal(d.side, 'old')
    assert.deepEqual(placeInView(d, del, at, locate(d, null, null), false), { first: 1, last: 1, state: 'here' })
  })
})

describe('the outbox: Send review waits while a prompt is up', () => {
  const setup = (file: string, s: { cur: OutboxSession }, r: { cur: Review | undefined }) => {
    const said: string[] = []
    const sent: [string, number[], number][] = []
    const changed: string[] = []
    let t = 100
    const box = new ReviewOutbox(file, {
      session: () => s.cur,
      review: async () => r.cur,
      say: async (_id, text) => {
        // The daemon refuses while a prompt waits (unlessAsking).
        if (s.cur?.ask) throw new Error('waits at a prompt')
        said.push(text)
      },
      sent: async (_s, id, ns, at) => void sent.push([id, ns, at]),
      changed: (id) => changed.push(id),
      now: () => ++t
    })
    return { box, said, sent, changed }
  }
  const rv = review([comment({ n: 1, body: 'First.' }), comment({ n: 2, body: 'Second.' })])

  test('no prompt: typed at once, then marked sent', async () => {
    const file = join(tmp, 'now.json')
    const { box, said, sent } = setup(file, { cur: { running: true, ask: null } }, { cur: rv })
    assert.deepEqual(await box.send({ session: 's1', review: rv.id, ns: [1, 2], followUp: false, note: 'Thanks.' }), { state: 'sent', at: 102 })
    assert.equal(said.length, 1)
    assert.equal(said[0], reviewText(rv, [1, 2], { note: 'Thanks.' }))
    assert.deepEqual(sent, [[rv.id, [1, 2], 102]])
    assert.deepEqual(await box.held('s1'), [])
  })

  test('a prompt up: held, nothing typed; edits made meanwhile go along; typed once the prompt goes', async () => {
    const file = join(tmp, 'held.json')
    const s = { cur: { running: true, ask: { title: 'Bash command' } } as OutboxSession }
    const r = { cur: rv as Review | undefined }
    const { box, said, sent, changed } = setup(file, s, r)
    assert.deepEqual(await box.send({ session: 's1', review: rv.id, ns: [1, 2], followUp: false }), { state: 'held', why: 'prompt' })
    assert.equal(said.length, 0)
    assert.equal((await box.held('s1')).length, 1)
    assert.ok(changed.includes('s1'))
    // Still up: a session update changes nothing.
    assert.equal(await box.deliver('s1'), null)
    assert.equal(said.length, 0)
    // R2 edited while it waits.
    r.cur = { ...rv, comments: rv.comments.map((c) => (c.n === 2 ? { ...c, body: 'Second, edited.' } : c)) }
    s.cur = { running: true, ask: null }
    assert.notEqual(await box.deliver('s1'), null)
    assert.equal(said.length, 1)
    assert.ok(said[0].includes('Second, edited.'))
    assert.equal(sent.length, 1)
    assert.deepEqual(await box.held('s1'), [])
    // Delivered once only.
    assert.equal(await box.deliver('s1'), null)
    assert.equal(said.length, 1)
  })

  test('kept over a restart: a new outbox reads the file and delivers', async () => {
    const file = join(tmp, 'restart.json')
    const s = { cur: { running: true, ask: { title: 'Permission' } } as OutboxSession }
    const first = setup(file, s, { cur: rv })
    await first.box.send({ session: 's1', review: rv.id, ns: [2], followUp: true, note: 'Again.' })
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).held.length, 1)
    s.cur = { running: true, ask: null }
    const second = setup(file, s, { cur: rv })
    await second.box.ready()
    assert.deepEqual(second.box.sessions(), ['s1'])
    await second.box.deliver('s1')
    assert.equal(second.said.length, 1)
    assert.match(second.said[0], /^Follow-up to code review rv-1a2b .*, 1 comment:/)
    assert.ok(second.said[0].endsWith('\n\nAgain.'))
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).held.length, 0)
  })

  test('a stopped session holds it too; cancel takes it back; a removed session drops it', async () => {
    const file = join(tmp, 'stopped.json')
    const s = { cur: { running: false } as OutboxSession }
    const { box, said } = setup(file, s, { cur: rv })
    assert.deepEqual(await box.send({ session: 's1', review: rv.id, ns: [1], followUp: false, note: 'n' }), { state: 'held', why: 'stopped' })
    const back = await box.cancel('s1', rv.id)
    assert.equal(back?.note, 'n')
    assert.deepEqual(await box.held('s1'), [])
    await box.send({ session: 's1', review: rv.id, ns: [1], followUp: false })
    s.cur = undefined
    await box.deliver('s1')
    assert.deepEqual(await box.held('s1'), [])
    assert.equal(said.length, 0)
    await assert.rejects(box.send({ session: 's1', review: rv.id, ns: [1], followUp: false }), /Unknown session/)
  })

  test('a newer send of the same review replaces the one held', async () => {
    const file = join(tmp, 'replace.json')
    const { box } = setup(file, { cur: { running: true, ask: { title: 'x' } } }, { cur: rv })
    await box.send({ session: 's1', review: rv.id, ns: [1], followUp: false })
    await box.send({ session: 's1', review: rv.id, ns: [1, 2], followUp: false })
    assert.deepEqual(
      (await box.held('s1')).map((h) => h.ns),
      [[1, 2]]
    )
  })
})

describe('the note is kept with the review', () => {
  test('stored and read back, so it survives a restart', async () => {
    const store = new ReviewStore(join(tmp, 'reviews'))
    await store.put(review([comment({ n: 1 })], { note: 'Keep each fix in its own commit.' }))
    assert.equal((await new ReviewStore(join(tmp, 'reviews')).list('s1'))[0].note, 'Keep each fix in its own commit.')
  })
})
