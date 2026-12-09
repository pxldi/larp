// The code review MCP tools on a temp git repository and a temp review folder: review_get, review_reply and
// review_show read and write the calling session's reviews only, check what they get, and find comments again
// after a fix. Also: the store keeps a reply against a stale copy from the panel, tells a watcher about another
// process's write, the open counts the board badge and the archive warnings use, and review_show in the chat.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { archiveNote, PLAIN, type ReviewCtx, reviewGet, reviewReply, reviewShow } from '../daemon/review-mcp.mts'
import { chatRows } from '../shared/chat.mts'
import type { TranscriptItem } from '../shared/protocol.ts'
import { isReviewShowCall, mergeReview, openCount, openWarning, rangeKey, type Review, type ReviewComment, reviewShown } from '../shared/review.mts'
import { ReviewStore } from '../shared/review-store.mts'
import { findRepo, resolveRange } from '../shared/vcs.mts'

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'wusel-review-mcp-')))
after(() => rmSync(tmp, { recursive: true, force: true }))

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Dev',
  GIT_AUTHOR_EMAIL: 'dev@example.com',
  GIT_COMMITTER_NAME: 'Dev',
  GIT_COMMITTER_EMAIL: 'dev@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null'
}
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8' }).trim()
const write = (dir: string, path: string, lines: string[]): void => {
  mkdirSync(join(dir, path, '..'), { recursive: true })
  writeFileSync(join(dir, path), `${lines.join('\n')}\n`)
}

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
  '}'
]

const repo = join(tmp, 'repo')
let c1 = ''
let c2 = ''
let store: ReviewStore
let ctx: ReviewCtx
let other: ReviewCtx
let clock = 1_000

before(() => {
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  write(repo, 'README.md', ['# Stock'])
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'start')
  write(repo, 'src/stock.ts', STOCK)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'stock')
  c1 = git(repo, 'rev-parse', 'HEAD')
  store = new ReviewStore(join(tmp, 'reviews'))
  ctx = { session: 'sess-a', dir: repo, store, now: () => ++clock }
  other = { session: 'sess-b', dir: repo, store, now: () => ++clock }
})

const text = (r: unknown): string => (r as { [PLAIN]: string })[PLAIN]

describe('review_show', () => {
  test('makes a review of the range with the agent as reviewer; Changes would find it by root and range', async () => {
    const r = await reviewShow(ctx, {
      range: c1.slice(0, 7),
      title: 'Stock  check',
      comments: [
        { path: 'src/stock.ts', line: 14, body: 'Can this go below zero?', kind: 'question' },
        { path: 'src/stock.ts', line: 7, end_line: 9, body: 'No check that n is positive.' }
      ]
    })
    assert.equal(r.reused, false)
    assert.equal(r.root, repo, "the session's own folder, as Changes compares it")
    assert.equal(r.title, 'Stock check')
    assert.equal(r.comments, 2)
    const [stored] = await store.list('sess-a')
    assert.equal(stored.id, r.review)
    assert.equal(stored.by, 'agent')
    assert.equal(stored.head, c1)
    const picked = await resolveRange((await findRepo(repo))!, { kind: 'commit', a: c1 })
    assert.equal(rangeKey(stored.range), rangeKey(picked.range), 'the same key a click on the commit in the picker makes')
    const [q, i] = stored.comments
    assert.deepEqual([q.n, q.kind, q.by, q.start, q.end, q.status, q.side], [1, 'question', 'agent', 14, 14, 'open', 'new'])
    assert.deepEqual(q.at, { from: stored.range.from, to: c1 })
    assert.equal(q.lines[0].text, '  return item.count - item.reserved')
    assert.deepEqual([i.n, i.kind, i.start, i.end, i.lines.length], [2, 'issue', 7, 9, 3])
    assert.deepEqual(q.replies, [])
  })

  test('reuses the review of the same range and numbers new comments on', async () => {
    const r = await reviewShow(ctx, { range: c1, comments: [{ path: 'src/stock.ts', line: 1, body: 'Export the type?', kind: 'nit' }] })
    assert.equal(r.reused, true)
    assert.equal(r.added, 'R3 src/stock.ts:1')
    const list = await store.list('sess-a')
    assert.equal(list.length, 1)
    assert.deepEqual(
      list[0].comments.map((c) => c.n),
      [1, 2, 3]
    )
    assert.equal(list[0].title, 'Stock check', 'a call without a title keeps it')
  })

  test('refuses lines outside the diff, files outside it, and bad arguments, and stores nothing then', async () => {
    const before = readFileSync(join(tmp, 'reviews', 'sess-a.json'), 'utf8')
    await assert.rejects(reviewShow(ctx, { range: c1, comments: [{ path: 'README.md', line: 1, body: 'x' }] }), /README.md is not in the diff/)
    await assert.rejects(reviewShow(ctx, { range: 'HEAD~1..HEAD', comments: [{ path: 'src/stock.ts', line: 40, body: 'x' }] }), /not all in the diff.*It shows lines 1–15/)
    await assert.rejects(reviewShow(ctx, { range: c1, comments: [{ path: 'src/stock.ts', line: 2, body: '' }] }), /body is missing/)
    await assert.rejects(reviewShow(ctx, { range: c1, comments: [{ path: 'src/stock.ts', line: 2, body: 'x', kind: 'praise' }] }), /kind must be one of/)
    await assert.rejects(reviewShow(ctx, { range: 'no-such-rev' }), /No revision/)
    await assert.rejects(reviewShow(ctx, { title: 'x'.repeat(81) }), /longer than 80/)
    await assert.rejects(reviewShow(ctx, { repo: tmp }), /not in a git or Mercurial repository/)
    assert.equal(readFileSync(join(tmp, 'reviews', 'sess-a.json'), 'utf8'), before)
  })

  test('a folder inside the session\'s own repository keeps the session\'s root; no range is the working copy', async () => {
    const r = await reviewShow(other, { repo: join(repo, 'src') })
    assert.equal(r.root, repo)
    assert.equal(r.range.kind, 'worktree')
    assert.equal(r.comments, 0)
    assert.equal((await store.list('sess-b')).length, 1)
    assert.equal((await store.list('sess-a')).length, 1, "another session's reviews are not touched")
  })
})

describe('review_reply and review_get', () => {
  test("only the calling session's reviews: another session's review id is unknown to it", async () => {
    const theirs = (await store.list('sess-b'))[0].id
    const mine = (await store.list('sess-a'))[0].id
    await assert.rejects(reviewReply(ctx, { review: theirs, n: 1, text: 'x' }), new RegExp(`no review ${theirs}. Its reviews: ${mine}`))
    await assert.rejects(reviewGet(ctx, { review: theirs }), /no review/)
    assert.equal((await store.list('sess-b'))[0].comments.length, 0)
  })

  test('checks the R number, the text, the status and the commit', async () => {
    const id = (await store.list('sess-a'))[0].id
    await assert.rejects(reviewReply(ctx, { review: id, n: 9, text: 'x' }), /has no R9. Its comments: R1, R2, R3/)
    await assert.rejects(reviewReply(ctx, { review: id, n: 'R', text: 'x' }), /R number/)
    await assert.rejects(reviewReply(ctx, { review: id, n: 1, text: '  ' }), /text is empty/)
    await assert.rejects(reviewReply(ctx, { review: id, n: 1, text: 'x'.repeat(4001) }), /longer than 4000/)
    await assert.rejects(reviewReply(ctx, { review: id, n: 1, text: 'x', status: 'done' }), /status must be addressed or wontfix/)
    await assert.rejects(reviewReply(ctx, { review: id, n: 1, text: 'x', commit: 'HEAD' }), /not a commit hash/)
    await assert.rejects(reviewReply(ctx, { review: id, n: 1, text: 'x', commit: 'deadbeef' }), /No commit deadbeef/)
    await assert.rejects(reviewReply(ctx, { review: 'rv-zz', n: 1, text: 'x' }), /not a review id/)
    assert.ok((await store.list('sess-a'))[0].comments.every((c) => !c.replies?.length))
  })

  test('a fix: addressed with the commit, wontfix with a reason; both stored with the replies', async () => {
    const id = (await store.list('sess-a'))[0].id
    // The fix: an import on top moves every line down by two, and R1's line is clamped.
    write(repo, 'src/stock.ts', ["import { clamp } from './clamp'", '', ...STOCK.slice(0, 13), '  return clamp(item.count - item.reserved, 0)', '}'])
    git(repo, 'commit', '-qam', 'fix: clamp stock (R1)')
    c2 = git(repo, 'rev-parse', 'HEAD')
    const a = await reviewReply(ctx, { review: id, n: 'R1', text: 'Clamped at zero.', status: 'addressed', commit: c2.slice(0, 7) })
    assert.deepEqual(a, { review: id, comment: 'R1', status: 'addressed', commit: c2.slice(0, 12), replies: 1, stillOpen: 'R2, R3' })
    const w = await reviewReply(ctx, { review: id, n: 2, text: 'Callers check n already.', status: 'wontfix' })
    assert.equal(w.status, "won't fix")
    const plain = await reviewReply(ctx, { review: id, n: 3, text: 'Will do in the next change.' })
    assert.equal(plain.status, 'open', 'no status: it stays')
    const r = (await store.list('sess-a'))[0]
    const [r1, r2, r3] = r.comments
    assert.equal(r1.status, 'addressed')
    assert.deepEqual(r1.replies, [{ by: 'agent', at: r1.replies![0].at, text: 'Clamped at zero.', commit: c2 }])
    assert.equal(r2.status, 'wontfix')
    assert.equal(r2.replies![0].text, 'Callers check n already.')
    assert.equal(r2.replies![0].commit, undefined)
    assert.equal(r3.status, 'open')
    assert.equal(r3.replies!.length, 1)
  })

  test('review_get: R numbers, statuses, where the comments sit now, the quoted lines and the replies', async () => {
    const out = text(await reviewGet(ctx, {}))
    const id = (await store.list('sess-a'))[0].id
    assert.match(out, new RegExp(`^${id} "Stock check" \\(your own review\\) · commit ${c1.slice(0, 7)} · repo .* · 1 open, 1 addressed, 1 won't fix`))
    assert.match(out, /^R1 addressed question, by you src\/stock.ts:16 \(its lines changed since the comment\)$/m)
    assert.match(out, /^R2 won't fix issue, by you src\/stock.ts:9–11 \(moved, was :7–9\)$/m)
    assert.match(out, /^ {3}\| export function reserve/m)
    assert.match(out, /↳ you, \d{4}-\d\d-\d\d \d\d:\d\d UTC, commit [0-9a-f]{12}:\n {5}Clamped at zero\./)
    assert.match(out, /Answer each open comment with review_reply/)
    assert.match(text(await reviewGet(other, {})), /0 comments|no comments/)
  })
})

describe('the store, with two writers', () => {
  test("the panel's stale copy keeps a reply the agent wrote meanwhile; a deleted comment stays deleted", async () => {
    const r = (await store.list('sess-a'))[0]
    // The panel's copy from before the replies, with R3 deleted and R1 marked done just now.
    const stale: Review = {
      ...r,
      comments: r.comments
        .filter((c) => c.n !== 3)
        .map((c) => ({ ...c, replies: [], status: c.n === 1 ? ('done' as const) : ('open' as const), updated: c.n === 1 ? clock + 100 : 0 }))
    }
    await store.put(stale)
    const got = (await store.list('sess-a'))[0]
    assert.deepEqual(
      got.comments.map((c) => [c.n, c.status, c.replies!.length]),
      [
        [1, 'done', 1],
        [2, 'wontfix', 1]
      ]
    )
  })

  test('mergeReview keeps comments added after the copy was taken', () => {
    const c = (n: number, updated = 1): ReviewComment => ({
      n,
      path: 'a',
      oldPath: null,
      side: 'new',
      start: 1,
      end: 1,
      lines: [],
      before: [],
      after: [],
      at: { from: 'a', to: null },
      body: '',
      kind: 'issue',
      status: 'open',
      created: 1,
      updated,
      sent: null,
      replies: []
    })
    const base = { v: 1, id: 'rv-0001', session: 's', vcs: 'git', root: '/r', range: { kind: 'worktree', from: 'a', to: null, label: '' }, head: 'a', created: 1, updated: 1, viewed: {} } as const
    const stored: Review = { ...base, next: 3, comments: [c(1), c(2, 5)], title: 'T' }
    const incoming: Review = { ...base, next: 2, comments: [c(1)] }
    const m = mergeReview(stored, incoming)
    assert.deepEqual(
      m.comments.map((x) => x.n),
      [1, 2]
    )
    assert.equal(m.next, 3)
    assert.equal(m.title, 'T')
  })

  test("a watcher hears of another process's write, once per burst", async () => {
    const dir = join(tmp, 'watched')
    const a = new ReviewStore(dir)
    const b = new ReviewStore(dir)
    const heard: string[] = []
    const stop = a.watch((s) => heard.push(s), 300)
    await new Promise((r) => setTimeout(r, 100))
    const r = (await store.list('sess-b'))[0]
    await b.put({ ...r, session: 'sess-w' })
    await b.put({ ...r, session: 'sess-w', updated: r.updated + 1 })
    for (let i = 0; i < 100 && !heard.length; i++) await new Promise((r) => setTimeout(r, 20))
    await new Promise((r) => setTimeout(r, 400))
    stop()
    // One call for the burst; a slow machine may split it, but it never names another session.
    assert.ok(heard.length >= 1 && heard.every((s) => s === 'sess-w'), JSON.stringify(heard))
  })

  test('writes from two stores at once all land', async () => {
    const dir = join(tmp, 'race')
    const a = new ReviewStore(dir)
    const b = new ReviewStore(dir)
    const r = (await store.list('sess-b'))[0]
    await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).put({ ...r, session: 'sess-r', id: `rv-${(i + 16).toString(16).padStart(4, '0')}` })))
    assert.equal((await a.list('sess-r')).length, 12)
  })
})

describe('open comments: badge count and archive warnings', () => {
  test('openCount counts open and discuss further over every review', async () => {
    const list = await store.list('sess-a')
    assert.equal(openCount(list), 0)
    const r = list[0]
    const two = [{ ...r, comments: r.comments.map((c) => ({ ...c, status: 'open' as const })) }, { ...r, id: 'rv-ffff', comments: [{ ...r.comments[0], status: 'discuss' as const }] }]
    assert.equal(openCount(two), 3)
    assert.equal(openWarning(two), `This session has 3 open review comments (${r.id}: R1, R2; rv-ffff: R1).`)
    assert.equal(openWarning(list), null)
  })

  test("archive_self's note names them, and is null without open comments", async () => {
    assert.equal(await archiveNote(ctx), null)
    await reviewShow(ctx, { range: c2, comments: [{ path: 'src/stock.ts', line: 16, body: 'Where is clamp from?', kind: 'question' }] })
    const note = await archiveNote(ctx)
    assert.match(note!, /^This session has 1 open review comment \(rv-[0-9a-f]{4}: R1\)\. Say so in your reply/)
  })
})

describe('review_show in the chat', () => {
  const call = (tool: string, args: Record<string, unknown>, id = 't0'): TranscriptItem => ({ k: 'tool', id, at: '', name: tool, tool, summary: '', args }) as TranscriptItem
  test("Claude Code's and agy's calls become a review row; the result gives the card its review", () => {
    assert.ok(isReviewShowCall({ tool: 'mcp__wusel__review_show', args: {} }))
    assert.ok(isReviewShowCall({ tool: 'call_mcp_tool', args: { ServerName: '"wusel"', ToolName: 'review_show', Arguments: '{"range":"HEAD"}' } }))
    assert.ok(!isReviewShowCall({ tool: 'mcp__other__review_show', args: {} }))
    const result = { review: 'rv-1a2b', root: '/r', range: { kind: 'commit', from: 'a', to: 'b', label: 'commit b' }, title: null, comments: 2 }
    const { rows } = chatRows([
      call('Read', {}),
      call('mcp__wusel__review_show', { range: 'HEAD' }, 't1'),
      { k: 'result', id: 't1', ok: true, text: JSON.stringify(result, null, 1) } as TranscriptItem
    ])
    const row = rows.find((r) => r.k === 'review')
    assert.ok(row && row.k === 'review')
    assert.deepEqual(reviewShown(row.call), result)
    assert.equal(reviewShown({ result: { ok: false, text: 'No revision HEAD~9.' } }), null)
  })
})
