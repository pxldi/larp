import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_ROOTS, projectRoots, recentRepos } from '../src/main/repos.mts'

function home(): string {
  const h = mkdtempSync(join(tmpdir(), 'wusel-repos-'))
  for (const [root, name, at] of [['projects', 'alpha', 2000], ['work/projects', 'beta', 3000], ['projects', 'plain', 4000]] as const) {
    mkdirSync(join(h, root, name), { recursive: true })
    if (name !== 'plain') {
      mkdirSync(join(h, root, name, '.git'))
      writeFileSync(join(h, root, name, '.git/index'), '')
      utimesSync(join(h, root, name, '.git/index'), at, at)
    }
  }
  return h
}

test('without projectRoots the usual folders are scanned, newest first, non-repos left out', async () => {
  const h = home()
  try {
    const roots = await projectRoots(h, join(h, '.config'))
    assert.deepEqual(roots, DEFAULT_ROOTS.map((r) => join(h, r)))
    assert.deepEqual(await recentRepos(roots), [join(h, 'work/projects/beta'), join(h, 'projects/alpha')])
  } finally {
    rmSync(h, { recursive: true, force: true })
  }
})

test('projectRoots in config.json replaces the defaults and expands ~', async () => {
  const h = home()
  try {
    mkdirSync(join(h, '.config/wusel'), { recursive: true })
    writeFileSync(join(h, '.config/wusel/config.json'), JSON.stringify({ projectRoots: ['~/projects', '~/projects', ''] }))
    const roots = await projectRoots(h, join(h, '.config'))
    assert.deepEqual(roots, [join(h, 'projects')])
    assert.deepEqual(await recentRepos(roots), [join(h, 'projects/alpha')])
  } finally {
    rmSync(h, { recursive: true, force: true })
  }
})
