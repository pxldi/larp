// Review fixes: comments found again after the code changed (in place, moved, changed, gone) on temp git and
// hg repositories, the new outcomes and how stored reviews read, the follow-up message, and a sent review
// recognised in the chat.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { parseDiff } from '../shared/files.mts'
import { withQuotes } from '../shared/quotes.mts'
import {
  anchorOf,
  isOpen,
  migrateReview,
  parseReviewMessage,
  placeComment,
  relocate,
  type Review,
  type ReviewComment,
  reviewHeader,
  reviewMessage,
  rowsOf,
  shortScope
} from '../shared/review.mts'
import { ReviewStore } from '../shared/review-store.mts'
import { adapterOf, findRepo, rangeChanges, resolveRange } from '../shared/vcs.mts'

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'wusel-fixes-')))
after(() => rmSync(tmp, { recursive: true, force: true }))

const hasHg = spawnSync('hg', ['--version'], { stdio: 'ignore' }).status === 0
const ENV = {
  ...process.env,
  HGPLAIN: '1',
  HGUSER: 'Dev <dev@example.com>',
  GIT_AUTHOR_NAME: 'Dev',
  GIT_AUTHOR_EMAIL: 'dev@example.com',
  GIT_COMMITTER_NAME: 'Dev',
  GIT_COMMITTER_EMAIL: 'dev@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null',
  HGRCPATH: ''
}
const sh = (cwd: string, cmd: string, ...args: string[]): string => execFileSync(cmd, args, { cwd, env: ENV, encoding: 'utf8' })
const write = (dir: string, path: string, text: string): void => {
  mkdirSync(join(dir, path, '..'), { recursive: true })
  writeFileSync(join(dir, path), text)
}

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
  range: { kind: 'range', from: 'a'.repeat(40), to: 'b'.repeat(40), label: '4 commits, 1111111 to 2222222' },
  head: 'b'.repeat(40),
  created: 1,
  updated: 1,
  next: comments.length + 1,
  comments,
  viewed: {},
  ...extra
})

// ---- The code under review and what the fixes did to it

const STOCK = [
  'export interface Item {',
  '  sku: string',
  '  count: number',
  '  reserved: number',
  '}',
  '',
  'export function reserve(items: Item[], sku: string, n: number): Item[] {',
  '  return items.map((i) => (i.sku === sku ? { ...i, reserved: i.reserved + n } : i))',
  '}',
  '',
  'export function inStock(items: Item[], sku: string): number {',
  '  const item = items.find((i) => i.sku === sku)',
  '  if (!item) return 0',
  '  return item.count - item.reserved',
  '}',
  '',
  'export function restock(items: Item[], sku: string, n: number): Item[] {',
  '  return items.map((i) => (i.sku === sku ? { ...i, count: i.count + n } : i))',
  '}',
  '',
  '// Old name, kept for the importer.',
  'export const addStock = restock'
]
const NOTES = ['export function note(text: string): string {', '  return `- ${text}`', '}']
/** A commit: an import on top (every line below moves down by two) and R2's line clamped. */
const FIXED = ["import { clamp } from './clamp'", '', ...STOCK.slice(0, 13), '  return clamp(item.count - item.reserved, 0)', ...STOCK.slice(14)]
/** Not committed: R3's two lines taken out. */
const UNCOMMITTED = FIXED.slice(0, -2)
const text = (lines: string[]): string => `${lines.join('\n')}\n`

/** R1 on reserve() (7–9), R2 on inStock's return (14), R3 on the old name (21–22), R4 in a file the fixes left alone. */
function commentsOn(stock: ReturnType<typeof parseDiff>[number], notes: ReturnType<typeof parseDiff>[number], at: { from: string; to: string | null }): ReviewComment[] {
  const on = (f: typeof stock, n: number, a: number, b: number): ReviewComment => {
    const rows = rowsOf(f)
    const i = rows.findIndex((l) => l.new === a)
    const j = rows.findIndex((l) => l.new === b)
    return comment({ n, ...anchorOf(f, rows, i, j), at, body: `R${n}` })
  }
  return [on(stock, 1, 7, 9), on(stock, 2, 14, 14), on(stock, 3, 21, 22), on(notes, 4, 2, 2)]
}

describe('a comment found again in the current text', () => {
  const file = parseDiff(
    ['diff --git a/src/stock.ts b/src/stock.ts', 'new file mode 100644', '--- /dev/null', '+++ b/src/stock.ts', `@@ -0,0 +1,${STOCK.length} @@`, ...STOCK.map((l) => `+${l}`)].join('\n')
  )[0]
  const notes = parseDiff(['diff --git a/src/notes.ts b/src/notes.ts', '--- /dev/null', '+++ b/src/notes.ts', '@@ -0,0 +1,3 @@', ...NOTES.map((l) => `+${l}`)].join('\n'))[0]
  const [r1, r2, r3, r4] = commentsOn(file, notes, { from: 'a'.repeat(40), to: 'b'.repeat(40) })

  test('in place: same lines, same numbers', () => {
    assert.deepEqual(relocate(r1, text(STOCK)), { state: 'here', start: 7, end: 9 })
    assert.deepEqual(relocate(r4, text(NOTES)), { state: 'here', start: 2, end: 2 })
  })

  test('moved: same lines, new numbers, also when the code itself moved', () => {
    assert.deepEqual(relocate(r1, text(FIXED)), { state: 'moved', start: 9, end: 11 })
    // reserve() cut out and put at the end of the file.
    const moved = [...STOCK.slice(0, 6), ...STOCK.slice(10), '', ...STOCK.slice(6, 9)]
    assert.deepEqual(relocate(r1, text(moved)), { state: 'moved', start: 20, end: 22 })
  })

  test('a comment made on one step counts from where its lines sat at the review head', () => {
    // Made on an early commit at line 7; by the head two lines came in above it, and the fixes left it there.
    assert.deepEqual(relocate(r1, text(FIXED)), { state: 'moved', start: 9, end: 11 })
    assert.deepEqual(relocate(r1, text(FIXED), relocate(r1, text(FIXED)).start), { state: 'here', start: 9, end: 11 })
  })

  test('changed: the lines were edited, the context around them is still there', () => {
    assert.deepEqual(relocate(r2, text(FIXED)), { state: 'changed', start: 16, end: 16 })
    // Grown to two lines.
    const two = [...STOCK.slice(0, 13), '  const free = item.count - item.reserved', '  return Math.max(0, free)', ...STOCK.slice(14)]
    assert.deepEqual(relocate(r2, text(two)), { state: 'changed', start: 14, end: 15 })
    // Only the context before it is left: as many lines after it as there were.
    const half = [...STOCK.slice(0, 13), '  return Math.max(0, item.count - item.reserved)', '}', '// restock', ...STOCK.slice(16)]
    assert.deepEqual(relocate(r2, text(half)), { state: 'changed', start: 14, end: 14 })
  })

  test('gone: the lines were taken out, or the context went with them, or the file did', () => {
    assert.deepEqual(relocate(r3, text(UNCOMMITTED)).state, 'gone')
    assert.equal(relocate(r2, text(['something', 'else entirely'])).state, 'gone')
    assert.equal(relocate(r4, null).state, 'gone')
    // A lone closing brace whose function was taken out: another `}` in the file is not it.
    const brace = comment({ n: 6, start: 19, end: 19, lines: [{ kind: 'add', text: '}', old: null, new: 19 }], before: STOCK.slice(15, 18), after: STOCK.slice(19, 22) })
    assert.equal(relocate(brace, text(STOCK.slice(0, 15))).state, 'gone')
    assert.deepEqual(relocate(brace, text(FIXED)), { state: 'moved', start: 21, end: 21 })
  })

  test('a comment on removed lines stays in place while they stay removed', () => {
    const del = comment({
      n: 5,
      side: 'old',
      start: 3,
      end: 3,
      lines: [{ kind: 'del', text: 'retry(3)', old: 3, new: null }],
      before: ['a', 'b'],
      after: ['c', 'd']
    })
    assert.deepEqual(relocate(del, 'a\nb\nc\nd\n'), { state: 'here', start: 2, end: 2 })
    assert.deepEqual(relocate(del, 'a\nb\nretry(3)\nc\nd\n'), { state: 'changed', start: 3, end: 3 })
    assert.equal(relocate(del, 'a\nb\nretry(5)\nc\nd\n').state, 'changed')
    assert.equal(relocate(del, 'x\ny\n').state, 'gone')
  })

  test('on an interdiff: the rows with the new numbers, and the state', () => {
    // The interdiff of a moved function: reserve() cut from the top and put at the end.
    const moved = parseDiff(
      [
        'diff --git a/src/stock.ts b/src/stock.ts',
        '--- a/src/stock.ts',
        '+++ b/src/stock.ts',
        '@@ -5,9 +5,5 @@',
        ' }',
        ' ',
        '-export function reserve(items: Item[], sku: string, n: number): Item[] {',
        '-  return items.map((i) => (i.sku === sku ? { ...i, reserved: i.reserved + n } : i))',
        '-}',
        '-',
        ' export function inStock(items: Item[], sku: string): number {',
        '   const item = items.find((i) => i.sku === sku)',
        '   if (!item) return 0',
        '@@ -20,3 +16,7 @@',
        ' ',
        ' // Old name, kept for the importer.',
        ' export const addStock = restock',
        '+',
        '+export function reserve(items: Item[], sku: string, n: number): Item[] {',
        '+  return items.map((i) => (i.sku === sku ? { ...i, reserved: i.reserved + n } : i))',
        '+}'
      ].join('\n')
    )[0]
    const now = { state: 'moved' as const, start: 20, end: 22 }
    const fixes = { from: 'b'.repeat(40), to: null }
    const rows = rowsOf(moved)
    const p = placeComment(r1, moved, fixes, now)!
    assert.equal(p.state, 'moved')
    assert.deepEqual([rows[p.first].text, rows[p.last].text], [STOCK[6], STOCK[8]])
    assert.equal(rows[p.first].kind, 'add')
    // Gone, or not in the interdiff at all: not placed in it.
    assert.equal(placeComment(r3, moved, fixes, { state: 'gone', start: 21, end: 22 }), null)
    assert.equal(placeComment(r2, moved, fixes, { state: 'here', start: 14, end: 14 }), null)
  })

  test('a comment made on the working copy checks its rows before it trusts its line numbers', () => {
    const wc = { from: 'a'.repeat(40), to: null }
    const [c1] = commentsOn(file, notes, wc)
    assert.deepEqual(placeComment(c1, file, wc), { first: 6, last: 8, state: 'here' })
    // Two lines added on top since: the same numbers now hold other text.
    const later = parseDiff(
      ['diff --git a/src/stock.ts b/src/stock.ts', '--- /dev/null', '+++ b/src/stock.ts', `@@ -0,0 +1,${FIXED.length} @@`, ...FIXED.map((l) => `+${l}`)].join('\n')
    )[0]
    assert.deepEqual(placeComment(c1, later, wc), { first: 8, last: 10, state: 'moved' })
  })
})

for (const vcs of ['git', 'hg'] as const) {
  describe(`review fixes on ${vcs}`, { skip: vcs === 'hg' && !hasHg ? 'hg is not installed' : false }, () => {
    test('the interdiff since the head, each comment in place, moved, changed or gone', async () => {
      const dir = join(tmp, vcs)
      mkdirSync(dir, { recursive: true })
      const commit = (msg: string): void => void (vcs === 'git' ? (sh(dir, 'git', 'add', '-A'), sh(dir, 'git', 'commit', '-qm', msg)) : sh(dir, 'hg', 'commit', '-qAm', msg))
      if (vcs === 'git') sh(dir, 'git', 'init', '-q', '-b', 'main')
      else sh(dir, 'hg', 'init')
      write(dir, 'README.md', '# Stock\n')
      commit('Start')
      write(dir, 'src/stock.ts', text(STOCK))
      write(dir, 'src/notes.ts', text(NOTES))
      commit('Add stock and notes')
      const repo = (await findRepo(dir))!
      const a = adapterOf(repo)
      const head = (await a.head(repo))!
      const base = await a.parent(repo, head)
      const reviewed = await rangeChanges(repo, base, head)
      const f = (path: string) => reviewed.files.find((x) => x.path === path)!
      const comments = commentsOn(f('src/stock.ts'), f('src/notes.ts'), { from: base, to: head })

      // The session's answer: one commit, then an uncommitted edit.
      write(dir, 'src/stock.ts', text(FIXED))
      write(dir, 'src/clamp.ts', 'export const clamp = (n: number, lo: number): number => Math.max(lo, n)\n')
      commit('Clamp the free count (R2)')
      write(dir, 'src/stock.ts', text(UNCOMMITTED))

      const { range, commits } = await resolveRange(repo, { kind: 'fixes', a: head, review: 'rv-1a2b' })
      assert.equal(range.kind, 'fixes')
      assert.equal(range.review, 'rv-1a2b')
      assert.equal(range.from, head)
      assert.equal(range.to, null)
      assert.deepEqual(
        commits.map((c) => c.subject),
        ['Clamp the free count (R2)']
      )
      assert.match(range.label, /^fixes for rv-1a2b: 1 commit since [0-9a-f]+ and the uncommitted changes$/)

      // The interdiff: the fix commit and the uncommitted edit, nothing from the review's own range.
      const fixes = await rangeChanges(repo, range.from, null)
      assert.deepEqual(
        fixes.files.map((x) => x.path),
        ['src/clamp.ts', 'src/stock.ts']
      )
      const now = new Map(comments.map((c) => [c.n, relocate(c, (() => { try { return readFileSync(join(dir, c.path), 'utf8') } catch { return null } })())]))
      assert.deepEqual(
        [...now].map(([n, p]) => [n, p.state, p.start]),
        [
          [1, 'moved', 9],
          [2, 'changed', 16],
          [3, 'gone', 21],
          [4, 'here', 2]
        ]
      )
      const stock = fixes.files.find((x) => x.path === 'src/stock.ts')!
      const placed = comments.map((c) => placeComment(c, stock, { from: range.from, to: null }, now.get(c.n)))
      // R2's new line is in the interdiff; R1 only moved and R3 is gone, so neither has rows there; R4's file is not in it.
      assert.equal(placed[1]?.state, 'changed')
      assert.equal(rowsOf(stock)[placed[1]!.first].text, '  return clamp(item.count - item.reserved, 0)')
      assert.equal(placed[0], null)
      assert.equal(placed[2], null)
      assert.equal(placed[3], null)
    })
  })
}

describe('outcomes and stored reviews', () => {
  test('open and discuss further count as open', () => {
    assert.deepEqual(
      (['open', 'discuss', 'done', 'resolved'] as const).map(isOpen),
      [true, true, false, false]
    )
  })

  test('a phase 1 review reads as it is, with no replies; an unknown status reads as open', () => {
    const old = { ...review([comment({ n: 1, status: 'resolved' }), comment({ n: 2 })]) }
    assert.deepEqual(migrateReview(old), { ...old, comments: old.comments.map((c) => ({ ...c, replies: [] })) })
    const odd = migrateReview({ ...old, comments: [{ ...old.comments[0], status: 'later' as never, sent: undefined }] })!
    assert.equal(odd.comments[0].status, 'open')
    assert.equal(odd.comments[0].sent, null)
    assert.equal(migrateReview({ ...old, v: 2 }), null)
    assert.equal(migrateReview(null), null)
  })

  test('the store migrates on read and keeps entries it cannot read', async () => {
    const dir = join(tmp, 'store')
    mkdirSync(dir, { recursive: true })
    const v1 = review([comment({ n: 1, status: 'resolved' }), { ...comment({ n: 2 }), status: 'later' as never }], { id: 'rv-0001', updated: 1 })
    const future = { ...review([], { id: 'rv-0002', updated: 2 }), v: 2, replies: [] }
    writeFileSync(join(dir, 's1.json'), JSON.stringify({ v: 1, reviews: [v1, future] }))
    const store = new ReviewStore(dir)
    const list = await store.list('s1')
    assert.deepEqual(
      list.map((r) => [r.id, r.comments.map((c) => c.status)]),
      [['rv-0001', ['resolved', 'open']]]
    )
    await store.put({ ...list[0], comments: list[0].comments.map((c) => ({ ...c, status: c.n === 2 ? 'discuss' : 'done' })), updated: 5 })
    await store.put(review([], { id: 'rv-0003', updated: 6 }))
    const raw = JSON.parse(readFileSync(join(dir, 's1.json'), 'utf8')).reviews as { id: string; v: number; comments: { status: string }[] }[]
    assert.deepEqual(
      raw.map((r) => [r.id, r.v]),
      [
        ['rv-0003', 1],
        ['rv-0001', 1],
        ['rv-0002', 2]
      ]
    )
    assert.deepEqual(
      raw[1].comments.map((c) => c.status),
      ['done', 'discuss']
    )
    await assert.rejects(store.put({ ...list[0], comments: [{ ...list[0].comments[0], status: 'later' as never }] }))
  })
})

describe('the follow-up message', () => {
  const r = review([
    comment({ n: 1, status: 'done', sent: 5, body: 'One' }),
    comment({
      n: 2,
      path: 'src/stock.ts',
      start: 14,
      end: 14,
      status: 'discuss',
      sent: 5,
      lines: [{ kind: 'add', text: '  return item.count - item.reserved', old: null, new: 14 }],
      body: 'Clamping at 0 hides the bug.\nCount it instead.'
    }),
    comment({ n: 4, path: 'src/clamp.ts', start: 1, end: 1, lines: [{ kind: 'add', text: 'export const clamp = 1', old: null, new: 1 }], body: 'Needs a test.', kind: 'nit' })
  ])

  test('says it follows up the review, names each comment new or to discuss, a moved one where it is now', () => {
    const m = reviewMessage(r, [r.comments[2], r.comments[1]], { followUp: true, now: new Map([[2, { state: 'changed' as const, start: 16, end: 16 }]]) })
    assert.equal(
      m,
      [
        'Follow-up to code review rv-1a2b of 4 commits, 1111111 to 2222222, 2 comments:',
        '',
        '**R2** src/stock.ts:16 (issue, discuss further)',
        '```typescript',
        '  return item.count - item.reserved',
        '```',
        'Clamping at 0 hides the bug.',
        'Count it instead.',
        '',
        '**R4** src/clamp.ts:1 (nit, new)',
        '```typescript',
        'export const clamp = 1',
        '```',
        'Needs a test.',
        '',
        'Fix each point in a commit of its own and name its R number in the commit message (R2, R4), or tell me per R number why you leave it as it is.'
      ].join('\n')
    )
    assert.deepEqual(reviewHeader(m.split('\n')[0]), { id: 'rv-1a2b', followUp: true, label: '4 commits, 1111111 to 2222222', count: 2 })
  })

  test('the first round stays as phase 1 sent it', () => {
    assert.match(reviewMessage(r, [r.comments[2]]), /^Code review rv-1a2b of 4 commits, 1111111 to 2222222, 1 comment:\n\n\*\*R4\*\* src\/clamp.ts:1 \(nit\)\n/)
  })
})

describe('a sent review in the chat', () => {
  const r = review([
    comment({ n: 1, path: 'src/report.ts', start: 4, end: 4, kind: 'question', lines: [{ kind: 'add', text: 'x', old: null, new: 4 }], body: 'Name the separator once.\nA constant reads better.' }),
    comment({
      n: 3,
      path: 'docs/usage.md',
      start: 9,
      end: 11,
      kind: 'nit',
      lines: [
        { kind: 'add', text: '```sh', old: null, new: 9 },
        { kind: 'add', text: '**R9** fake.ts:1 (issue)', old: null, new: 10 },
        { kind: 'add', text: '```', old: null, new: 11 }
      ],
      body: '\n\nShow the output too.'
    }),
    comment({ n: 2, path: 'src/old.ts', side: 'old', start: 7, end: 7, lines: [{ kind: 'del', text: 'retry(3)', old: 7, new: null }], body: 'Why did this go?' })
  ])
  const msg = reviewMessage(r, r.comments)

  test('the review, its comments and the text around it', () => {
    const sent = withQuotes(['An earlier answer, quoted.', { text: msg, raw: true }], 'Start with R2, please.')
    const p = parseReviewMessage(sent)!
    assert.equal(p.id, 'rv-1a2b')
    assert.equal(p.followUp, false)
    assert.equal(shortScope(p.label), '4 commits')
    assert.equal(p.before, '> An earlier answer, quoted.')
    assert.equal(p.after, 'Start with R2, please.')
    assert.deepEqual(p.comments, [
      { n: 1, where: 'src/report.ts:4', side: 'new', kind: 'question', tag: null, first: 'Name the separator once.' },
      { n: 2, where: 'src/old.ts:7', side: 'old', kind: 'issue', tag: null, first: 'Why did this go?' },
      { n: 3, where: 'docs/usage.md:9–11', side: 'new', kind: 'nit', tag: null, first: 'Show the output too.' }
    ])
  })

  test('a follow-up, and messages that only look like one', () => {
    const f = parseReviewMessage(reviewMessage(r, [r.comments[0]], { followUp: true }))!
    assert.equal(f.followUp, true)
    assert.equal(f.comments[0].tag, 'new')
    // Cut short (no closing line), quoted in a fence, or plain text.
    assert.equal(parseReviewMessage(msg.split('\n').slice(0, -1).join('\n')), null)
    assert.equal(parseReviewMessage(`\`\`\`\n${msg}\n\`\`\``), null)
    assert.equal(parseReviewMessage('Code review rv-1a2b is next on my list.'), null)
  })

  test('range labels in a few words', () => {
    assert.equal(shortScope('commit 1a2b3c4'), 'commit 1a2b3c4')
    assert.equal(shortScope('1 commit, 1a2b3c4'), '1 commit')
    assert.equal(shortScope('the working copy against main (1a2b3c4)'), 'working copy')
    assert.equal(shortScope('the uncommitted changes on 1a2b3c4'), 'uncommitted changes')
  })
})
