// Reviews: the message "Send review" types into the session, R numbers in the chat, viewed ticks, the store.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { parseDiff } from '../shared/files.mts'
import {
  diffHash,
  fenceFor,
  findReviewRefs,
  linkReviews,
  newReviewId,
  parseReviewHref,
  placeComment,
  rangeKey,
  type Review,
  type ReviewComment,
  reviewHref,
  reviewMessage
} from '../shared/review.mts'
import { ReviewStore } from '../shared/review-store.mts'

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'larp-review-')))
after(() => rmSync(tmp, { recursive: true, force: true }))

const comment = (c: Partial<ReviewComment> & Pick<ReviewComment, 'n'>): ReviewComment => ({
  path: 'src/a.ts',
  oldPath: null,
  side: 'new',
  start: 1,
  end: 1,
  lines: [],
  before: [],
  after: [],
  at: { from: 'a'.repeat(40), to: 'b'.repeat(40) },
  body: '',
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
  range: { kind: 'range', from: 'a'.repeat(40), to: 'b'.repeat(40), label: '3 commits, 1111111 to 2222222' },
  head: 'b'.repeat(40),
  created: 1,
  updated: 1,
  next: comments.length + 1,
  comments,
  viewed: {},
  ...extra
})

describe('the review message', () => {
  test('header, each comment with its lines in a fence, closing line', () => {
    const r = review([
      comment({
        n: 1,
        path: 'src/limit.ts',
        start: 12,
        end: 13,
        kind: 'issue',
        body: 'This refills before it checks the time.\n',
        lines: [
          { kind: 'add', text: '  const b = buckets.get(key) ?? fill(plan)', old: null, new: 12 },
          { kind: 'ctx', text: '  return b.take(1)', old: 10, new: 13 }
        ]
      }),
      comment({
        n: 3,
        path: 'docs/notes.md',
        start: 4,
        end: 6,
        kind: 'nit',
        body: 'The example has a typo.',
        lines: [
          { kind: 'add', text: '```ts', old: null, new: 4 },
          { kind: 'add', text: 'allow(key)', old: null, new: 5 },
          { kind: 'add', text: '```', old: null, new: 6 }
        ]
      }),
      comment({
        n: 2,
        path: 'src/old.ts',
        side: 'old',
        start: 7,
        end: 7,
        kind: 'question',
        body: 'Why did this go?',
        lines: [{ kind: 'del', text: 'retry(3)', old: 7, new: null }]
      })
    ])
    assert.equal(
      reviewMessage(r, r.comments),
      [
        'Code review rv-1a2b of 3 commits, 1111111 to 2222222, 3 comments:',
        '',
        '**R1** src/limit.ts:12–13 (issue)',
        '```typescript',
        '  const b = buckets.get(key) ?? fill(plan)',
        '  return b.take(1)',
        '```',
        'This refills before it checks the time.',
        '',
        '**R2** src/old.ts:7 before the change (question)',
        '```typescript',
        'retry(3)',
        '```',
        'Why did this go?',
        '',
        '**R3** docs/notes.md:4–6 (nit)',
        '````markdown',
        '```ts',
        'allow(key)',
        '```',
        '````',
        'The example has a typo.',
        '',
        'Fix each point in a commit of its own and name its R number in the commit message (R1, R2, R3), or tell me per R number why you leave it as it is.'
      ].join('\n')
    )
  })

  test('a subset, and rows from both sides as a diff', () => {
    const r = review([
      comment({ n: 1, body: 'one' }),
      comment({
        n: 2,
        path: 'Makefile',
        start: 3,
        end: 4,
        body: 'two',
        lines: [
          { kind: 'del', text: 'all: old', old: 3, new: null },
          { kind: 'add', text: 'all: new', old: null, new: 3 },
          { kind: 'ctx', text: '\tbuild', old: 4, new: 4 }
        ]
      })
    ])
    const m = reviewMessage(r, [r.comments[1]])
    assert.match(m, /^Code review rv-1a2b of 3 commits, 1111111 to 2222222, 1 comment:/)
    assert.ok(m.includes('**R2** Makefile:3–4 (issue)\n```diff\n-all: old\n+all: new\n \tbuild\n```\ntwo'))
    assert.ok(!m.includes('R1'))
    assert.ok(m.endsWith('(R2), or tell me per R number why you leave it as it is.'))
  })

  test('fences grow past the longest backtick run', () => {
    assert.equal(fenceFor('plain'), '```')
    assert.equal(fenceFor('a `b` c'), '```')
    assert.equal(fenceFor('```\nx\n```'), '````')
    assert.equal(fenceFor('`````'), '``````')
  })
})

describe('R numbers in the chat', () => {
  const older = review([comment({ n: 1 }), comment({ n: 2 })], { id: 'rv-0001', updated: 10 })
  const newer = review([comment({ n: 2 }), comment({ n: 3 })], { id: 'rv-0002', updated: 20 })

  test('only R numbers a review of the session has', () => {
    const refs = findReviewRefs('Fixed R2 and R3 in 1a2b3c4, R9 is not mine, and rv-0001#R2 too.', [older, newer])
    assert.deepEqual(
      refs.map((r) => [r.review, r.n]),
      [
        ['rv-0002', 2],
        ['rv-0002', 3],
        ['rv-0001', 2]
      ]
    )
    // A bare R1 is the newest review that has an R1.
    assert.deepEqual(findReviewRefs('R1', [older, newer])[0].review, 'rv-0001')
  })

  test('no review, no chips; words that only look like one stay text', () => {
    assert.deepEqual(findReviewRefs('Fixed R2.', []), [])
    assert.deepEqual(findReviewRefs('PR2, R2-D2, R2x, /R2, v.R2, rv-9999#R2', [older, newer]), [])
  })

  test('the remark plugin links text, never code spans, code blocks or links', () => {
    type N = { type: string; value?: string; url?: string; children?: N[] }
    const tree: N = {
      type: 'root',
      children: [
        { type: 'paragraph', children: [{ type: 'text', value: 'See R2 and ' }, { type: 'inlineCode', value: 'R3' }, { type: 'text', value: '.' }] },
        { type: 'code', value: 'R2 in a block' },
        { type: 'paragraph', children: [{ type: 'link', url: 'https://x', children: [{ type: 'text', value: 'R3' }] }] }
      ]
    }
    linkReviews([newer])()(tree)
    const p = tree.children![0].children!
    assert.deepEqual(
      p.map((n) => n.type),
      ['text', 'link', 'text', 'inlineCode', 'text']
    )
    assert.equal(p[1].url, reviewHref('rv-0002', 2))
    assert.deepEqual(parseReviewHref(p[1].url), { review: 'rv-0002', n: 2 })
    assert.equal(tree.children![1].value, 'R2 in a block')
    assert.equal(tree.children![2].children![0].url, 'https://x')
    assert.equal(parseReviewHref('https://example.com/#larp-review/rv-0002/R2'), null)
  })
})

describe('review bits', () => {
  test('a viewed tick holds while the file diff is the same', () => {
    const d = (t: string) => parseDiff(`diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+${t}\n`)[0]
    assert.equal(diffHash(d('b')), diffHash(d('b')))
    assert.notEqual(diffHash(d('b')), diffHash(d('c')))
  })

  test('ids are unique in the session; the worktree view keeps its key', () => {
    let i = 0
    const seq = [0x1a2b / 0x10000, 0x1a2b / 0x10000, 0x3c4d / 0x10000]
    assert.equal(newReviewId(['rv-1a2b'], () => seq[i++]), 'rv-3c4d')
    assert.equal(rangeKey({ kind: 'worktree', from: 'a', to: null }), 'worktree')
    assert.equal(rangeKey({ kind: 'since', from: 'a', to: null }), 'a..wc')
  })

  test('the store keeps reviews per session in its own folder and refuses junk', async () => {
    const store = new ReviewStore(join(tmp, 'reviews'))
    const r = review([comment({ n: 1, body: 'x' })])
    await store.put(r)
    await store.put({ ...r, updated: 5, comments: [...r.comments, comment({ n: 2 })] })
    await store.put(review([], { id: 'rv-ffff', updated: 9 }))
    assert.deepEqual(
      (await store.list('s1')).map((x) => [x.id, x.comments.length]),
      [
        ['rv-ffff', 0],
        ['rv-1a2b', 2]
      ]
    )
    assert.equal(JSON.parse(readFileSync(join(tmp, 'reviews', 's1.json'), 'utf8')).reviews.length, 2)
    await assert.rejects(store.put({ ...r, id: '../evil' } as Review))
    await assert.rejects(store.put({ ...r, session: '../x' } as Review))
    await store.remove('s1', 'rv-ffff')
    assert.deepEqual(
      (await store.list('s1')).map((x) => x.id),
      ['rv-1a2b']
    )
    assert.deepEqual(await store.list('other'), [])
  })
})

describe('where a comment sits', () => {
  const at = { from: 'a'.repeat(40), to: 'b'.repeat(40) }
  const file = (pre: string[]) =>
    parseDiff(
      [
        'diff --git a/src/a.ts b/src/a.ts',
        '--- a/src/a.ts',
        '+++ b/src/a.ts',
        `@@ -1,3 +1,${pre.length + 4} @@`,
        ...pre.map((l) => `+${l}`),
        ' one',
        '-two',
        '+TWO',
        '+2.5',
        ' three'
      ].join('\n')
    )[0]
  const c = comment({
    n: 1,
    start: 2,
    end: 3,
    at,
    lines: [
      { kind: 'del', text: 'two', old: 2, new: null },
      { kind: 'add', text: 'TWO', old: null, new: 2 },
      { kind: 'add', text: '2.5', old: null, new: 3 }
    ]
  })

  test('on the diff it was made on, by its line numbers', () => {
    assert.deepEqual(placeComment(c, file([]), at), { first: 2, last: 3, state: 'here' })
  })

  test('on another diff, by its text, the run nearest its old place', () => {
    // x, y, one, -two, TWO, 2.5, three: the commented lines moved down by two.
    assert.deepEqual(placeComment(c, file(['x', 'y']), { from: 'c'.repeat(40), to: null }), { first: 4, last: 5, state: 'moved' })
    assert.equal(placeComment({ ...c, path: 'src/b.ts' }, file([]), at), null)
    assert.equal(placeComment(c, { ...file([]), hunks: [] }, { from: 'c'.repeat(40), to: null }), null)
  })
})
