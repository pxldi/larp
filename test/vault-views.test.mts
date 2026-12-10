// The renderer's shared vault state (lib/vault.ts, and the link index in shared/vault.mts): each view's open
// note, the link index and file reads that several views share.
import assert from 'node:assert/strict'
import { test } from 'node:test'

const store = new Map<string, string>([
  ['vault-note:@vault', JSON.stringify({ path: 'Projects/ACME Launch.md', heading: 'Rollout', at: 5 })],
  ['vault-note:broken', '{not json'],
  ['vault-note:nopath', JSON.stringify({ heading: 'x', at: 1 })]
])
const reads: string[] = []
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k)
  },
  window: {
    vault: {
      read: (path: string) => {
        reads.push(path)
        return new Promise((ok) => setTimeout(() => ok({ kind: 'text', text: `# ${path}`, mtime: 1 }), 5))
      }
    }
  }
})
const { getVaultNote, readVault, setVaultNote } = await import('../src/renderer/src/lib/vault.ts')
const { linkIndexOf } = await import('../shared/vault.mts')
const { VAULT } = await import('../src/renderer/src/lib/layout.ts')

test('the Vault tab finds its note again after a reload; a broken or empty entry is no note', () => {
  assert.deepEqual(getVaultNote(VAULT), { path: 'Projects/ACME Launch.md', heading: 'Rollout', at: 5 })
  assert.equal(getVaultNote('broken'), null)
  assert.equal(getVaultNote('nopath'), null)
  assert.equal(getVaultNote('never'), null)
})

test('each view has its own note, stored under its own key', () => {
  setVaultNote(VAULT, { path: 'Home.md', at: 10, edit: true })
  setVaultNote('session-1', { path: 'Ops/Runbook.md', at: 11 })
  assert.equal(getVaultNote(VAULT)!.path, 'Home.md')
  assert.equal(getVaultNote('session-1')!.path, 'Ops/Runbook.md')
  assert.deepEqual(JSON.parse(store.get('vault-note:@vault')!), { path: 'Home.md', at: 10, edit: true })
  // The tree's open folders use `vault-tree:<view>`: the two never share a key.
  assert.ok(![...store.keys()].some((k) => k.startsWith('vault-tree:')))
  setVaultNote(VAULT, null)
  assert.equal(getVaultNote(VAULT), null)
  assert.equal(store.has('vault-note:@vault'), false)
  assert.equal(getVaultNote('session-1')!.path, 'Ops/Runbook.md')
})

test('two views showing the same list share one link index', () => {
  const list = { root: '/v', files: [{ path: 'Home.md', kind: 'note' as const, mtime: 1, size: 1 }], dirs: [], truncated: false }
  assert.equal(linkIndexOf(list), linkIndexOf(list))
  assert.notEqual(linkIndexOf(list), linkIndexOf({ ...list }))
})

test('two views reading the same file at once make one read; a later read reads again', async () => {
  reads.length = 0
  const [a, b, c] = await Promise.all([readVault('Home.md'), readVault('Home.md'), readVault('Ops/Runbook.md')])
  assert.deepEqual(reads, ['Home.md', 'Ops/Runbook.md'])
  assert.equal(a, b)
  assert.notEqual(a, c)
  await readVault('Home.md')
  assert.deepEqual(reads, ['Home.md', 'Ops/Runbook.md', 'Home.md'])
})
