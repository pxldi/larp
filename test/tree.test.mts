import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { ancestors, buildIndex, childrenOf, filterPaths, fuzzy, parseStatus, rollUp, visibleRows } from '../shared/tree.mts'
import { Trees } from '../src/main/files.mts'

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'wusel-tree-')))
after(() => rmSync(tmp, { recursive: true, force: true }))

const names = (es: { name: string }[] | null): string[] => (es ?? []).map((e) => e.name)

describe('git status as marks', () => {
  test('each kind, renames skip their old path', () => {
    const out = [' M src/a.ts', 'M  src/b.ts', 'A  src/new.ts', 'AM src/new2.ts', ' D gone.ts', 'D  staged-gone.ts', 'R  lib/to.ts', 'lib/from.ts', '?? notes/todo.md', 'UU conflict.ts', ''].join('\0')
    assert.deepEqual(parseStatus(out), {
      'src/a.ts': 'modified',
      'src/b.ts': 'modified',
      'src/new.ts': 'added',
      'src/new2.ts': 'added',
      'gone.ts': 'deleted',
      'staged-gone.ts': 'deleted',
      'lib/to.ts': 'renamed',
      'notes/todo.md': 'untracked',
      'conflict.ts': 'modified'
    })
  })

  test('a subfolder session: the prefix is cut, paths outside it dropped', () => {
    const out = [' M app/src/a.ts', '?? app/b.ts', ' M other/c.ts', 'R  app/x.ts', 'other/y.ts', ''].join('\0')
    assert.deepEqual(parseStatus(out, 'app/'), { 'src/a.ts': 'modified', 'b.ts': 'untracked', 'x.ts': 'renamed' })
  })
})

describe('folder roll-up', () => {
  test('every ancestor takes the strongest mark below it', () => {
    const up = rollUp({ 'a/b/c.ts': 'untracked', 'a/b/d.ts': 'modified', 'a/e.ts': 'added', 'x/y/z.ts': 'deleted' })
    assert.equal(up.get('a/b'), 'modified')
    assert.equal(up.get('a'), 'modified')
    assert.equal(up.get('x/y'), 'deleted')
    assert.equal(up.get('x'), 'deleted')
    assert.equal(up.get(''), 'modified')
    assert.equal(up.has('a/b/c.ts'), false)
  })

  test('a weaker mark found later does not lower a folder; a stronger one raises it all the way up', () => {
    const up = rollUp({ 'a/b/one.ts': 'untracked', 'a/two.ts': 'untracked', 'a/b/c/three.ts': 'modified' })
    assert.equal(up.get('a/b/c'), 'modified')
    assert.equal(up.get('a/b'), 'modified')
    assert.equal(up.get('a'), 'modified')
    assert.equal(up.get(''), 'modified')
    const order = rollUp({ 'a/b/c/three.ts': 'modified', 'a/b/one.ts': 'untracked' })
    assert.equal(order.get('a/b'), 'modified')
  })

  test('nothing changed: no marks', () => {
    assert.equal(rollUp({}).size, 0)
  })
})

describe('the index and its rows', () => {
  const index = buildIndex(['src/b.ts', 'src/a10.ts', 'src/a2.ts', 'src/lib/x.ts', 'README.md', 'docs/z.md', '.github/ci.yml', 'Zeta.txt'])

  test('folders first, natural order, case ignored', () => {
    assert.deepEqual(names(childrenOf(index, '')), ['.github', 'docs', 'src', 'README.md', 'Zeta.txt'])
    assert.deepEqual(names(childrenOf(index, 'src')), ['lib', 'a2.ts', 'a10.ts', 'b.ts'])
    assert.deepEqual(childrenOf(index, 'src/lib'), [{ name: 'x.ts', path: 'src/lib/x.ts', dir: false }])
    assert.equal(childrenOf(index, 'nope'), null)
  })

  test('rows follow the open folders, and an open folder without entries yet is loading', () => {
    const known = new Map([
      ['', childrenOf(index, '')!],
      ['src', childrenOf(index, 'src')!]
    ])
    const rows = visibleRows((d) => known.get(d), new Set(['src', 'src/lib']))
    assert.deepEqual(
      rows.map((r) => `${'  '.repeat(r.depth)}${r.name}${r.loading ? ' …' : ''}`),
      ['.github', 'docs', 'src', '  lib …', '  a2.ts', '  a10.ts', '  b.ts', 'README.md', 'Zeta.txt']
    )
  })

  test('deep folders are linked all the way up, in any order of the paths', () => {
    const deep = buildIndex(['a/b/c/d/one.ts', 'a/b/c/d/two.ts', 'a/b/x/three.ts', 'a/top.ts', 'Z.md'])
    assert.deepEqual(names(childrenOf(deep, '')), ['a', 'Z.md'])
    assert.deepEqual(names(childrenOf(deep, 'a')), ['b', 'top.ts'])
    assert.deepEqual(names(childrenOf(deep, 'a/b')), ['c', 'x'])
    assert.deepEqual(names(childrenOf(deep, 'a/b/c')), ['d'])
    assert.deepEqual(names(childrenOf(deep, 'a/b/c/d')), ['one.ts', 'two.ts'])
  })

  test('ancestors', () => {
    assert.deepEqual(ancestors('a/b/c.ts'), ['a', 'a/b'])
    assert.deepEqual(ancestors('c.ts'), [])
  })
})

describe('the name filter', () => {
  const paths = [
    'src/renderer/src/components/side/SidePanel.tsx',
    'src/renderer/src/components/side/Explorer.tsx',
    'src/main/inside.ts',
    'shared/tree.mts',
    'test/tree.test.mts',
    'docs/sidebar-notes.md',
    'README.md'
  ]

  test('characters in order, case ignored; others do not match', () => {
    assert.ok(fuzzy('spnl', 'src/side/SidePanel.tsx'))
    assert.equal(fuzzy('zz', 'src/side/SidePanel.tsx'), null)
    assert.equal(fuzzy('lenap', 'SidePanel.tsx'), null)
  })

  test('the hit positions point at the matched characters', () => {
    const h = fuzzy('exp', 'side/Explorer.tsx')!
    assert.deepEqual(
      h.at.map((i) => 'side/Explorer.tsx'[i]),
      ['E', 'x', 'p']
    )
  })

  test('a name match ranks above a match across folders, a run above scattered letters', () => {
    assert.deepEqual(
      filterPaths(paths, 'tree').hits.map((h) => h.path),
      ['shared/tree.mts', 'test/tree.test.mts']
    )
    assert.equal(filterPaths(paths, 'sidepanel').hits[0].path, 'src/renderer/src/components/side/SidePanel.tsx')
    assert.equal(filterPaths(paths, 'expl').hits[0].path, 'src/renderer/src/components/side/Explorer.tsx')
  })

  test('word starts win: `sp` finds SidePanel before inside', () => {
    assert.equal(filterPaths(paths, 'sp').hits[0].path, 'src/renderer/src/components/side/SidePanel.tsx')
  })

  test('a slash in the query matches across folders', () => {
    assert.equal(filterPaths(paths, 'side/ex').hits[0].path, 'src/renderer/src/components/side/Explorer.tsx')
    assert.equal(fuzzy('side/ex', 'docs/sidebar-notes.md'), null)
  })

  test('limit and total', () => {
    const many = Array.from({ length: 3000 }, (_, i) => `pkg/m${i}/index.ts`)
    const r = filterPaths(many, 'index', 50)
    assert.equal(r.hits.length, 50)
    assert.equal(r.total, 3000)
  })

  test('fast enough for a large repository', () => {
    const many = Array.from({ length: 50_000 }, (_, i) => `packages/p${i % 97}/src/module${i}/file${i}.ts`)
    const t = performance.now()
    filterPaths(many, 'mod12fi')
    const ms = performance.now() - t
    assert.ok(ms < 500, `took ${ms} ms`)
  })
})

describe('the explorer in main', () => {
  const sh = (cwd: string, ...args: string[]): void => void execFileSync('git', args, { cwd, stdio: 'ignore' })
  const repo = join(tmp, 'repo')
  mkdirSync(join(repo, 'src/lib'), { recursive: true })
  mkdirSync(join(repo, 'build'), { recursive: true })
  mkdirSync(join(repo, 'app/src'), { recursive: true })
  writeFileSync(join(repo, '.gitignore'), 'build/\n*.log\n')
  writeFileSync(join(repo, 'src/a.ts'), 'a\n')
  writeFileSync(join(repo, 'src/lib/b.ts'), 'b\n')
  writeFileSync(join(repo, 'gone.ts'), 'x\n')
  writeFileSync(join(repo, 'staged-gone.ts'), 'x\n')
  writeFileSync(join(repo, 'app/src/main.ts'), 'm\n')
  sh(repo, 'init', '-q', '-b', 'main')
  sh(repo, 'add', '.')
  sh(repo, '-c', 'commit.gpgsign=false', '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'init')
  writeFileSync(join(repo, 'src/a.ts'), 'a changed\n')
  writeFileSync(join(repo, 'src/lib/new.ts'), 'new\n')
  writeFileSync(join(repo, 'build/out.js'), 'ignored\n')
  writeFileSync(join(repo, 'debug.log'), 'ignored\n')
  rmSync(join(repo, 'gone.ts'))
  sh(repo, 'rm', '-q', 'staged-gone.ts')

  test('lists what git lists: ignored files and .git left out, untracked and deleted files in', async () => {
    const t = new Trees()
    const d = await t.tree('s1', repo, ['', 'src', 'src/lib', 'build', '.git'], true)
    assert.equal(d.root, repo)
    assert.equal(d.git, true)
    assert.deepEqual(names(d.children['']), ['app', 'src', '.gitignore', 'gone.ts', 'staged-gone.ts'])
    assert.deepEqual(names(d.children['src/lib']), ['b.ts', 'new.ts'])
    assert.equal(d.children.build, undefined)
    assert.equal(d.children['.git'], undefined)
    assert.deepEqual(d.marks, { 'src/a.ts': 'modified', 'src/lib/new.ts': 'untracked', 'gone.ts': 'deleted', 'staged-gone.ts': 'deleted' })
  })

  test('a fresh call sees a new file; a cached one does not run git again', async () => {
    const t = new Trees()
    await t.tree('s2', repo, [''], true)
    writeFileSync(join(repo, 'src/later.ts'), 'later\n')
    try {
      assert.deepEqual(names((await t.tree('s2', repo, ['src'], false)).children.src), ['lib', 'a.ts'])
      const d = await t.tree('s2', repo, ['src'], true)
      assert.deepEqual(names(d.children.src), ['lib', 'a.ts', 'later.ts'])
      assert.equal(d.marks['src/later.ts'], 'untracked')
    } finally {
      rmSync(join(repo, 'src/later.ts'))
    }
  })

  test('a session in a subfolder sees that subfolder, with its marks relative to it', async () => {
    writeFileSync(join(repo, 'app/src/main.ts'), 'm changed\n')
    try {
      const d = await new Trees().tree('s3', join(repo, 'app'), ['', 'src'], true)
      assert.deepEqual(names(d.children['']), ['src'])
      assert.deepEqual(d.marks, { 'src/main.ts': 'modified' })
    } finally {
      sh(repo, 'checkout', '-q', '--', 'app/src/main.ts')
    }
  })

  test('find searches every file, not only the loaded folders', async () => {
    const r = await new Trees().find('s4', repo, 'new', 10)
    assert.deepEqual(
      r.hits.map((h) => h.path),
      ['src/lib/new.ts']
    )
    assert.equal((await new Trees().find('s4', repo, 'out.js', 10)).total, 0)
  })

  test('outside git: a walk without .git', async () => {
    const plain = join(tmp, 'plain')
    mkdirSync(join(plain, 'notes/.git'), { recursive: true })
    writeFileSync(join(plain, 'notes/a.md'), 'a')
    writeFileSync(join(plain, 'notes/.git/HEAD'), 'x')
    const d = await new Trees().tree('s5', plain, ['', 'notes'], true)
    assert.equal(d.git, false)
    assert.deepEqual(names(d.children.notes), ['a.md'])
    assert.deepEqual(d.marks, {})
  })
})
