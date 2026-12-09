// The Forge panel: which forge a remote is on, both forges' states in one set of words, the job log cut down
// for the session, and the GitLab token that never reaches the disk in plain text.
import './isolate.mts'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkStatus, dotOf, type ForgePipeline, forgeOf, githubStatus, gitlabStatus, parseRemote, parseRemotes, pickRemote, pollDelay, rateOf } from '../shared/forge.mts'
import { ansiSpans, fenceFor, findAll, firstError, jobQuote, logLines, trimLog } from '../shared/forge-log.mts'
import { GitHub, splitHttp, toChange as ghChange } from '../src/main/forge/github.mts'
import { apiBase, GitLab, toChange as glChange } from '../src/main/forge/gitlab.mts'
import { ForgeTokens } from '../src/main/forge/tokens.mts'

const GL = 'https://gitlab.example.com'
const where = (remote: string, gitlab: string | null = GL, ghHosts: string[] = ['github.com']) => forgeOf(remote, { gitlab, ghHosts })

// ---- Remotes

test('GitHub remotes in https, scp-like ssh and ssh:// form', () => {
  for (const r of ['https://github.com/acme/shop.git', 'https://github.com/acme/shop', 'git@github.com:acme/shop.git', 'ssh://git@github.com/acme/shop.git', 'https://token@github.com/acme/shop/']) {
    const w = where(r)
    assert.equal(w?.kind, 'github', r)
    assert.equal(w?.host, 'github.com', r)
    assert.equal(w?.project, 'acme/shop', r)
    assert.equal(w?.web, 'https://github.com/acme/shop', r)
  }
})

test('a self-hosted GitLab with subgroups, over https and over ssh on its own port', () => {
  const https = where('https://gitlab.example.com/acme/platform/payments/shop.git')
  assert.deepEqual(https, { kind: 'gitlab', host: 'gitlab.example.com', project: 'acme/platform/payments/shop', web: 'https://gitlab.example.com/acme/platform/payments/shop', known: true })
  const ssh = where('ssh://git@gitlab.example.com:2222/acme/platform/payments/shop.git')
  assert.equal(ssh?.kind, 'gitlab')
  assert.equal(ssh?.project, 'acme/platform/payments/shop')
  assert.equal(where('git@gitlab.example.com:acme/platform/shop.git')?.project, 'acme/platform/shop')
})

test('a GitLab below a path keeps the path in its web address but not in the project', () => {
  const w = where('https://example.com/gitlab/acme/shop.git', 'https://example.com/gitlab/')
  assert.equal(w?.kind, 'gitlab')
  assert.equal(w?.project, 'acme/shop')
  assert.equal(w?.web, 'https://example.com/gitlab/acme/shop')
  // ssh has no such prefix.
  assert.equal(where('git@example.com:acme/shop.git', 'https://example.com/gitlab')?.project, 'acme/shop')
})

test('a GitLab on a local port matches its remote with the port', () => {
  const w = where('http://127.0.0.1:18080/acme/platform/shop.git', 'http://127.0.0.1:18080')
  assert.equal(w?.kind, 'gitlab')
  assert.equal(w?.host, '127.0.0.1:18080')
  assert.equal(w?.project, 'acme/platform/shop')
})

test('GitHub Enterprise: a host gh is logged in to', () => {
  const w = where('git@github.acme.example.com:platform/shop.git', GL, ['github.com', 'github.acme.example.com'])
  assert.deepEqual(w, { kind: 'github', host: 'github.acme.example.com', project: 'platform/shop', web: 'https://github.acme.example.com/platform/shop', known: true })
  // Without the login it is still GitHub by its name, but unknown, so the panel asks for a login.
  assert.equal(where('https://github.acme.example.com/platform/shop', GL, ['github.com'])?.known, false)
})

test('a gitlab.* host that is not the configured one asks for a token; any other host is no forge', () => {
  const w = where('git@gitlab.other.example.com:acme/shop.git')
  assert.equal(w?.kind, 'gitlab')
  assert.equal(w?.known, false)
  assert.equal(where('git@git.example.com:acme/shop.git'), null)
  assert.equal(where('/srv/git/shop.git'), null)
  assert.equal(where('file:///srv/git/shop.git'), null)
})

test('nonsense and path tricks are not remotes', () => {
  assert.equal(parseRemote(''), null)
  assert.equal(parseRemote('https://github.com/acme'), null)
  assert.equal(parseRemote('https://github.com/acme/../shop'), null)
  // A GitHub path is owner/repo; deeper is not a repository.
  assert.equal(where('https://github.com/acme/shop/tree/main'), null)
})

test('the remote to follow: the upstream, else origin, else the first', () => {
  const list = parseRemotes('history\tgit@github.com:acme/old.git (fetch)\nhistory\tgit@github.com:acme/old.git (push)\norigin\tgit@github.com:acme/shop.git (fetch)\norigin\tgit@github.com:acme/shop.git (push)\n')
  assert.deepEqual(list.map((r) => r.name), ['history', 'origin'])
  assert.equal(pickRemote(list, null)?.name, 'origin')
  assert.equal(pickRemote(list, 'history')?.name, 'history')
  assert.equal(pickRemote([list[0]], null)?.name, 'history')
  assert.equal(pickRemote([], null), null)
})

// ---- Status

test('GitHub run and job states', () => {
  assert.equal(githubStatus('queued', null), 'pending')
  assert.equal(githubStatus('in_progress', null), 'running')
  assert.equal(githubStatus('waiting', null), 'manual')
  assert.equal(githubStatus('completed', 'success'), 'passed')
  assert.equal(githubStatus('completed', 'failure'), 'failed')
  assert.equal(githubStatus('completed', 'timed_out'), 'failed')
  assert.equal(githubStatus('completed', 'cancelled'), 'canceled')
  assert.equal(githubStatus('completed', 'skipped'), 'skipped')
  assert.equal(githubStatus('completed', 'action_required'), 'manual')
})

test('GitHub checks: check runs and commit statuses', () => {
  assert.equal(checkStatus({ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE' }), 'failed')
  assert.equal(checkStatus({ __typename: 'CheckRun', status: 'IN_PROGRESS' }), 'running')
  assert.equal(checkStatus({ __typename: 'StatusContext', state: 'SUCCESS' }), 'passed')
  assert.equal(checkStatus({ __typename: 'StatusContext', state: 'ERROR' }), 'failed')
  assert.equal(checkStatus({ __typename: 'StatusContext', state: 'PENDING' }), 'pending')
})

test('GitLab pipeline and job states', () => {
  for (const s of ['created', 'waiting_for_resource', 'preparing', 'pending', 'scheduled']) assert.equal(gitlabStatus(s), 'pending', s)
  assert.equal(gitlabStatus('running'), 'running')
  assert.equal(gitlabStatus('canceling'), 'running')
  assert.equal(gitlabStatus('success'), 'passed')
  assert.equal(gitlabStatus('failed'), 'failed')
  assert.equal(gitlabStatus('canceled'), 'canceled')
  assert.equal(gitlabStatus('skipped'), 'skipped')
  assert.equal(gitlabStatus('manual'), 'manual')
})

const pipe = (id: number, sha: string, status: ForgePipeline['status']): ForgePipeline => ({
  id,
  number: id,
  title: 'ci',
  status,
  sha,
  url: '',
  createdAt: '',
  startedAt: null,
  finishedAt: null
})

test('the dot: the newest commit’s pipelines together', () => {
  assert.equal(dotOf([]), null)
  assert.equal(dotOf([pipe(3, 'b', 'passed'), pipe(2, 'b', 'running'), pipe(1, 'a', 'failed')]), 'running')
  assert.equal(dotOf([pipe(3, 'b', 'passed'), pipe(2, 'b', 'failed')]), 'failed')
  // An older commit's failure does not count.
  assert.equal(dotOf([pipe(3, 'b', 'passed'), pipe(1, 'a', 'failed')]), 'passed')
  assert.equal(dotOf([pipe(3, 'b', 'canceled')]), null)
})

test('a GitHub pull request: draft, conflict, checks and reviews', () => {
  const c = ghChange({
    number: 42,
    title: 'feat: checkout',
    url: 'https://github.com/acme/shop/pull/42',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'CONFLICTING',
    mergeStateStatus: 'DIRTY',
    baseRefName: 'main',
    author: { login: 'ada' },
    reviewRequests: [{ login: 'grace' }, { slug: 'acme/reviewers' }],
    latestReviews: [{ author: { login: 'linus' }, state: 'APPROVED' }, { author: { login: 'ken' }, state: 'CHANGES_REQUESTED' }],
    statusCheckRollup: [
      { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE' },
      { __typename: 'CheckRun', status: 'IN_PROGRESS' },
      { __typename: 'StatusContext', state: 'SUCCESS' }
    ]
  })!
  assert.equal(c.state, 'open')
  assert.equal(c.mergeable, 'conflict')
  assert.deepEqual(c.checks, { passed: 2, failed: 1, pending: 1, total: 4 })
  assert.deepEqual(c.reviewers.map((r) => `${r.name}:${r.state}`), ['linus:approved', 'ken:changes', 'grace:requested', 'acme/reviewers:requested'])
  assert.equal(c.approvals.given, 1)
  assert.equal(ghChange({ number: 1, url: 'u', state: 'OPEN', isDraft: true, mergeable: 'UNKNOWN' })!.state, 'draft')
  assert.equal(ghChange({ number: 1, url: 'u', state: 'OPEN', mergeable: 'UNKNOWN' })!.mergeable, 'checking')
  assert.equal(ghChange({ number: 1, url: 'u', state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED' })!.mergeable, 'blocked')
  assert.equal(ghChange({ number: 1, url: 'u', state: 'MERGED', mergeable: 'UNKNOWN' })!.mergeable, null)
})

test('a GitLab merge request: draft, conflicts, approvals and blocked reasons', () => {
  const c = glChange(
    { iid: 7, title: 'Draft: payments', web_url: `${GL}/acme/shop/-/merge_requests/7`, state: 'opened', draft: true, detailed_merge_status: 'not_approved', target_branch: 'main', reviewers: [{ username: 'grace' }, { username: 'linus' }] },
    { approved_by: [{ user: { username: 'linus' } }], approvals_required: 2 },
    []
  )
  assert.equal(c.state, 'draft')
  assert.equal(c.mergeable, 'blocked')
  assert.equal(c.mergeNote, 'approvals missing')
  assert.deepEqual(c.approvals, { given: 1, required: 2 })
  assert.deepEqual(c.reviewers.map((r) => `${r.name}:${r.state}`), ['linus:approved', 'grace:requested'])
  assert.equal(glChange({ iid: 1, state: 'opened', has_conflicts: true }, null, []).mergeable, 'conflict')
  assert.equal(glChange({ iid: 1, state: 'opened', detailed_merge_status: 'mergeable' }, null, []).mergeable, 'yes')
  assert.equal(glChange({ iid: 1, state: 'merged' }, null, []).state, 'merged')
})

// ---- Polling

test('polls fast while something runs, slow when not, and waits for the reset when the limit runs low', () => {
  const now = 1_000_000_000_000
  assert.equal(pollDelay({ live: true, rate: null, now }), 10_000)
  assert.equal(pollDelay({ live: false, rate: { remaining: 4000, reset: now / 1000 + 600 }, now }), 60_000)
  assert.equal(pollDelay({ live: true, rate: { remaining: 20, reset: now / 1000 + 300 }, now }), 301_000)
  assert.equal(pollDelay({ live: true, rate: { remaining: 20, reset: now / 1000 + 9999 }, now }), 15 * 60_000)
  assert.deepEqual(rateOf({ 'X-RateLimit-Remaining': '4811', 'X-RateLimit-Reset': '1796829123' }, now), { remaining: 4811, reset: 1796829123 })
  assert.deepEqual(rateOf({ 'RateLimit-Remaining': '10', 'RateLimit-Reset': '1796829000' }, now), { remaining: 10, reset: 1796829000 })
  assert.deepEqual(rateOf({ 'Retry-After': '30' }, now), { remaining: 0, reset: now / 1000 + 30 })
})

// ---- Logs

test('a GitHub log loses its BOM and timestamps, a GitLab trace its section markers, \\r redraws keep the end', () => {
  assert.deepEqual(logLines('﻿2026-01-05T10:00:00.1234567Z ##[group]Run npm test\r\n2026-01-05T10:00:01.0000000Z ok\n'), ['##[group]Run npm test', 'ok'])
  assert.deepEqual(logLines('\x1b[0Ksection_start:1736070000:step_script\r\x1b[0K\x1b[36;1mExecuting "step_script"\x1b[0;m\nsection_end:1736070001:step_script\r\x1b[0K\n'), [
    '\x1b[36;1mExecuting "step_script"\x1b[0;m',
    ''
  ])
  assert.deepEqual(logLines('Downloading 10%\rDownloading 50%\rDownloading 100%\n'), ['Downloading 100%'])
})

test('ANSI colours become spans', () => {
  assert.deepEqual(ansiSpans('\x1b[31;1mFAIL\x1b[0m src/a.test.ts'), [{ text: 'FAIL', fg: 1, bold: true }, { text: ' src/a.test.ts' }])
  assert.deepEqual(ansiSpans('\x1b[38;5;196mred\x1b[39m \x1b[38;2;1;2;3mrgb'), [{ text: 'red', fg: 'rgb(255,0,0)' }, { text: ' ' }, { text: 'rgb', fg: 'rgb(1,2,3)' }])
  assert.deepEqual(ansiSpans('\x1b[92mok\x1b[K'), [{ text: 'ok', fg: 10 }])
})

test('the first error, with the runner’s closing line only as the last resort', () => {
  assert.equal(firstError(['npm ci', 'added 300 packages', 'src/cart.ts(12,5): error TS2322: Type mismatch', 'ERROR: Job failed: exit code 1']), 2)
  assert.equal(firstError(['build', 'Found 0 errors.', 'ERROR: Job failed: exit code 1']), 2)
  assert.equal(firstError(['##[group]Run npm test', 'not ok 3 - cart totals', '##[error]Process completed with exit code 1.']), 1)
  assert.equal(firstError([' ✓ adds', ' × refunds a partial amount', ' FAIL refunds']), 1)
  assert.equal(firstError(['a 3×4 grid', 'all good']), -1)
})

const longLog = (errAt: number, n: number): string[] => Array.from({ length: n }, (_, i) => (i === errAt ? '\x1b[31mError: payment declined\x1b[0m' : `line ${i}`))

test('trimming keeps a short log whole, the end of a log without an error, and the error in a long one', () => {
  assert.equal(trimLog(longLog(5, 30)).lines.length, 30)
  const none = trimLog(Array.from({ length: 200 }, (_, i) => `line ${i}`))
  assert.equal(none.lines.length, 80)
  assert.equal(none.lines[79], 'line 199')
  // The error near the end: the last 80 lines hold it.
  const late = trimLog(longLog(180, 200))
  assert.equal(late.lines.length, 80)
  assert.equal(late.gap, 0)
  assert.equal(late.lines[late.error], 'Error: payment declined')
  // Early in a long log: the part around it, a gap, the last lines.
  const early = trimLog(longLog(50, 1000))
  assert.equal(early.lines.length, 80)
  assert.equal(early.lines[early.error], 'Error: payment declined')
  assert.equal(early.lines[0], 'line 42')
  assert.equal(early.lines[early.lines.length - 1], 'line 999')
  assert.equal(early.gap, 1000 - 20 - (42 + 60))
  assert.equal(early.lines[early.gapAt], 'line 980')
})

test('the quote for the session: which job, where, and the log in a fence it cannot close', () => {
  const q = jobQuote({
    job: { name: 'test:unit', stage: 'test', url: `${GL}/acme/shop/-/jobs/1102` },
    pipeline: { number: 311, id: 9001 },
    project: 'acme/shop',
    branch: 'feat/checkout',
    log: longLog(50, 1000)
  })
  assert.equal(q.label, 'CI · test:unit failed')
  const [head, , open] = q.text.split('\n')
  assert.equal(head, `CI job test:unit failed (stage test, pipeline #311, branch feat/checkout, acme/shop): ${GL}/acme/shop/-/jobs/1102`)
  assert.equal(open, '```text')
  assert.ok(q.text.endsWith('\n```'))
  assert.ok(q.text.includes('\nError: payment declined\n'))
  assert.ok(q.text.includes(`… ${1000 - 20 - 102} lines left out …`))
  assert.ok(!q.text.includes('\x1b'))
  // 80 log lines and the gap line between the fences.
  assert.equal(q.text.split('\n').length, 2 + 1 + 80 + 1 + 1)
  assert.equal(fenceFor('a ``` b ```` c'), '`````')
  const fenced = jobQuote({ job: { name: 'lint', stage: '', url: 'u' }, pipeline: { number: null, id: 5 }, project: 'acme/shop', branch: null, log: ['```', 'Error: x'] })
  assert.ok(fenced.text.includes('\n````text\n'))
  assert.ok(fenced.text.includes('(pipeline #5, acme/shop)'))
})

test('search finds every match, case-insensitive', () => {
  assert.deepEqual(findAll(['Error a error', 'none', 'ERROR'], 'error'), [
    { line: 0, at: 0 },
    { line: 0, at: 8 },
    { line: 2, at: 0 }
  ])
  assert.deepEqual(findAll(['x'], ''), [])
})

// ---- Adapters against fakes

test('gh api -i output splits into status, headers and body', () => {
  const h = splitHttp('HTTP/2.0 404 Not Found\r\nX-Ratelimit-Remaining: 12\r\n\r\n{"message":"Not Found"}')
  assert.equal(h.status, 404)
  assert.equal(h.headers['x-ratelimit-remaining'], '12')
  assert.equal(h.body, '{"message":"Not Found"}')
})

test('GitHub through a fake gh: the branch’s runs, the rate limit, and retry of failed jobs only', async () => {
  const calls: string[][] = []
  const gh = new GitHub(async (args) => {
    calls.push(args)
    if (args[0] === 'api' && args.includes('POST')) return { code: 0, out: 'HTTP/2.0 201 Created\r\n\r\n', err: '' }
    const runs = { workflow_runs: [{ id: 11, run_number: 4, name: 'ci', status: 'in_progress', head_sha: 'b', created_at: '2026-01-05T10:00:00Z' }] }
    return { code: 0, out: `HTTP/2.0 200 OK\r\nX-Ratelimit-Remaining: 4000\r\nX-Ratelimit-Reset: 1900000000\r\n\r\n${JSON.stringify(runs)}`, err: '' }
  })
  const w = { kind: 'github' as const, host: 'github.com', project: 'acme/shop', web: '' }
  const list = await gh.pipelines(w, 'feat/checkout')
  assert.equal(list[0].status, 'running')
  assert.deepEqual(gh.rate, { remaining: 4000, reset: 1900000000 })
  assert.deepEqual(calls[0], ['api', '-i', 'repos/acme/shop/actions/runs?branch=feat%2Fcheckout&per_page=10'])
  await gh.act(w, 'retry', 'pipeline', 11, true)
  assert.deepEqual(calls[1], ['api', '-i', '--method', 'POST', 'repos/acme/shop/actions/runs/11/rerun-failed-jobs'])
  await assert.rejects(gh.act(w, 'cancel', 'job', 3), /whole runs/)
  // GitHub Enterprise goes through --hostname.
  await gh.pipelines({ ...w, host: 'github.acme.example.com' }, 'x')
  assert.deepEqual(calls[2].slice(0, 3), ['api', '--hostname', 'github.acme.example.com'])
})

test('GitLab: the token only in a header, https only, and a read-only token named on 403', async () => {
  assert.throws(() => apiBase('http://gitlab.example.com'), /https/)
  assert.equal(apiBase('http://127.0.0.1:18080'), 'http://127.0.0.1:18080/api/v4')
  assert.equal(apiBase('https://example.com/gitlab/'), 'https://example.com/gitlab/api/v4')
  const seen: { url: string; headers: Record<string, string>; method?: string }[] = []
  const gl = GitLab.at(
    async (url, init) => {
      seen.push({ url, headers: init.headers, method: init.method })
      if (init.method === 'POST') return new Response('{"message":"403 Forbidden"}', { status: 403 })
      return new Response('[]', { status: 200, headers: { 'RateLimit-Remaining': '1999', 'RateLimit-Reset': '1900000000' } })
    },
    GL,
    'glpat-ACME-FAKE'
  )
  const w = { kind: 'gitlab' as const, host: 'gitlab.example.com', project: 'acme/platform/shop', web: '' }
  assert.deepEqual(await gl.pipelines(w, 'feat/checkout', 7), [])
  assert.equal(seen[0].url, `${GL}/api/v4/projects/acme%2Fplatform%2Fshop/pipelines?ref=feat%2Fcheckout&per_page=10`)
  assert.equal(seen[1].url, `${GL}/api/v4/projects/acme%2Fplatform%2Fshop/merge_requests/7/pipelines?per_page=10`)
  assert.equal(seen[0].headers['PRIVATE-TOKEN'], 'glpat-ACME-FAKE')
  assert.ok(!seen.some((s) => s.url.includes('glpat')))
  assert.deepEqual(gl.rate, { remaining: 1999, reset: 1900000000 })
  await assert.rejects(gl.act(w, 'cancel', 'job', 5), /api scope/)
})

// ---- The token store

const TOKEN = 'glpat-ACME-0123456789abcdef'
const fakeCrypt = { encrypt: (p: string) => Buffer.from([...Buffer.from(p)].map((b) => b ^ 0x5a)), decrypt: (c: Buffer) => Buffer.from([...c].map((b) => b ^ 0x5a)).toString() }
const allFiles = (dir: string): string => readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')

test('with a keyring the token is stored encrypted, never in plain text', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wusel-forge-'))
  const t = new ForgeTokens(dir, () => fakeCrypt)
  const info = await t.set(GL, TOKEN, 'ada')
  assert.deepEqual(info, { url: GL, user: 'ada', stored: 'keyring' })
  assert.ok(!allFiles(dir).includes(TOKEN))
  assert.ok(!allFiles(dir).includes(Buffer.from(TOKEN).toString('base64')))
  assert.deepEqual(readdirSync(dir).sort(), ['forge-secrets.json', 'forge.json'])
  // A new store (a restart) reads it back through the keyring.
  assert.equal(await new ForgeTokens(dir, () => fakeCrypt).token(), TOKEN)
  // info never carries the token.
  assert.ok(!JSON.stringify(await t.info()).includes(TOKEN))
  await t.remove()
  assert.deepEqual(readdirSync(dir), [])
})

test('without a keyring nothing secret is written: the token lasts until wusel quits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wusel-forge-'))
  const t = new ForgeTokens(dir, () => null)
  assert.deepEqual(await t.set(GL, TOKEN, null), { url: GL, user: null, stored: 'memory' })
  assert.equal(await t.token(), TOKEN)
  assert.deepEqual(readdirSync(dir), ['forge.json'])
  assert.ok(!allFiles(dir).includes(TOKEN))
  // After a restart the address is known, the token is not.
  assert.deepEqual(await new ForgeTokens(dir, () => null).info(), { url: GL, user: null, stored: null })
})
