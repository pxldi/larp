import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import LZString from 'lz-string'
import { decompress, parsePluginDrawing } from '../shared/excalidraw-md.mts'
import {
  cleanName,
  findLinks,
  isHidden,
  linkIndex,
  parseWikilink,
  resolveLink,
  splitFrontmatter,
  textHit,
  validRel,
  vaultKind
} from '../shared/vault.mts'
import { rootPath, Vault, VaultRefused, vaultPath } from '../src/main/vault.mts'

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'larp-vault-')))
after(() => rmSync(tmp, { recursive: true, force: true }))

const put = (root: string, rel: string, text: string): void => {
  mkdirSync(join(root, rel, '..'), { recursive: true })
  writeFileSync(join(root, rel), text)
}

describe('vault files', () => {
  test('kinds by name', () => {
    assert.equal(vaultKind('a/Plan.md'), 'note')
    assert.equal(vaultKind('Board.excalidraw'), 'drawing')
    assert.equal(vaultKind('Sketch.excalidraw.md'), 'plugin-drawing')
    assert.equal(vaultKind('img/Logo.PNG'), 'image')
    assert.equal(vaultKind('data.json'), null)
    assert.equal(vaultKind('.md'), 'note')
  })

  test('dot folders are hidden and never valid paths', () => {
    assert.ok(isHidden('.obsidian/app.json'))
    assert.ok(isHidden('a/.trash/x.md'))
    assert.ok(!isHidden('a/b.md'))
    for (const bad of ['', '/etc/passwd', '../x.md', 'a/../../x.md', 'a//b.md', '.obsidian/workspace.json', 'a/.git/config', 'a\\b.md', 'a\0.md', 5, null])
      assert.equal(validRel(bad), false, String(bad))
    assert.ok(validRel('Projects/ACME launch.md'))
  })

  test('names for new files', () => {
    assert.equal(cleanName('  a/b:c  '), 'a b c')
    assert.equal(cleanName('..hidden'), 'hidden')
    assert.equal(cleanName('[[x]]#^'), 'x')
  })

  test('the vault folder as typed', () => {
    assert.equal(rootPath('~/notes/', '/home/u'), '/home/u/notes')
    assert.equal(rootPath('/srv/vault//', '/home/u'), '/srv/vault')
    assert.equal(rootPath('notes', '/home/u'), null)
    assert.equal(rootPath('/', '/home/u'), null)
    assert.equal(rootPath('  ', '/home/u'), null)
  })
})

describe('frontmatter', () => {
  test('flat YAML as properties', () => {
    const { props, body, bodyLine } = splitFrontmatter(
      '---\ntitle: "ACME launch"\ntags: [plan, q3]\naliases:\n  - Launch\n  - Go-live\nstatus: draft # not a comment in YAML values\nempty:\n---\n# Body\n'
    )
    assert.deepEqual(props, [
      { key: 'title', value: 'ACME launch' },
      { key: 'tags', value: ['plan', 'q3'] },
      { key: 'aliases', value: ['Launch', 'Go-live'] },
      { key: 'status', value: 'draft # not a comment in YAML values' },
      { key: 'empty', value: '' }
    ])
    assert.equal(body, '# Body\n')
    assert.equal(bodyLine, 10)
  })

  test('lists written flush with the key', () => {
    const { props } = splitFrontmatter('---\ntags:\n- one\n- two\n---\n')
    assert.deepEqual(props, [{ key: 'tags', value: ['one', 'two'] }])
  })

  test('none, or a rule further down', () => {
    assert.equal(splitFrontmatter('# Title\n\n---\na: b\n---\n').props, null)
    assert.equal(splitFrontmatter('text').body, 'text')
  })

  test('a nested block stays as text under its key', () => {
    const { props } = splitFrontmatter('---\nowner:\n  name: Dana\n  team: ops\n---\n')
    assert.deepEqual(props, [{ key: 'owner', value: ['name: Dana', 'team: ops'] }])
  })
})

describe('links', () => {
  test('wikilink parts', () => {
    assert.deepEqual(parseWikilink('Note#Next steps|the plan'), { target: 'Note', heading: 'Next steps', alias: 'the plan', embed: false })
    assert.deepEqual(parseWikilink('#Top'), { target: '', heading: 'Top', alias: null, embed: false })
    assert.deepEqual(parseWikilink('logo.png', true), { target: 'logo.png', heading: null, alias: null, embed: true })
  })

  test('links outside code only, with their lines', () => {
    const text = 'See [[Alpha]] and [[b/Beta|B]].\n\n```\n[[NotALink]]\n```\nAnd `[[Nope]]` but ![[pic.png]]\n[md](Gamma%20note.md#x) [web](https://example.com) [anchor](#top)\n'
    assert.deepEqual(findLinks(text), [
      { target: 'Alpha', kind: 'wiki', line: 0 },
      { target: 'b/Beta', kind: 'wiki', line: 0 },
      { target: 'pic.png', kind: 'embed', line: 5 },
      { target: 'Gamma note.md', kind: 'md', line: 6 }
    ])
  })

  const idx = linkIndex([
    'Home.md',
    'Projects/ACME/Plan.md',
    'Archive/Plan.md',
    'Plan.md',
    'Projects/Roadmap.md',
    'Zeta/Deep/Roadmap.md',
    'Areas/Ops/Runbook.md',
    'Areas/Dev/Runbook.md',
    'img/logo.png',
    'Boards/Flow.excalidraw',
    'Sketch.excalidraw.md'
  ])

  test('by name anywhere, shortest path wins', () => {
    assert.equal(resolveLink('Roadmap', 'Home.md', idx), 'Projects/Roadmap.md')
    assert.equal(resolveLink('Plan', 'Projects/ACME/Plan.md', idx), 'Plan.md')
    // Same depth: fewer characters, then by name.
    assert.equal(resolveLink('Runbook', 'Home.md', idx), 'Areas/Dev/Runbook.md')
  })

  test('the path as written, from the top or from the note', () => {
    assert.equal(resolveLink('Archive/Plan', 'Home.md', idx), 'Archive/Plan.md')
    assert.equal(resolveLink('Projects/ACME/Plan.md', 'Home.md', idx), 'Projects/ACME/Plan.md')
    assert.equal(resolveLink('../Roadmap', 'Projects/ACME/Plan.md', idx), 'Projects/Roadmap.md')
    assert.equal(resolveLink('ACME/Plan', 'Home.md', idx), 'Projects/ACME/Plan.md')
    assert.equal(resolveLink('Ops/Runbook', 'Home.md', idx), 'Areas/Ops/Runbook.md')
  })

  test('case, extensions, headings and drawings', () => {
    assert.equal(resolveLink('home', 'Plan.md', idx), 'Home.md')
    assert.equal(resolveLink('logo.png', 'Home.md', idx), 'img/logo.png')
    assert.equal(resolveLink('Flow.excalidraw', 'Home.md', idx), 'Boards/Flow.excalidraw')
    assert.equal(resolveLink('Sketch.excalidraw', 'Home.md', idx), 'Sketch.excalidraw.md')
    assert.equal(resolveLink('', 'Home.md', idx), 'Home.md')
  })

  test('unresolved', () => {
    assert.equal(resolveLink('Nowhere', 'Home.md', idx), null)
    assert.equal(resolveLink('Other/Plan', 'Home.md', idx), null)
    assert.equal(resolveLink('../../x', 'Home.md', idx), null)
  })
})

describe('search', () => {
  test('a text hit needs every word and marks the first', () => {
    const text = 'Intro\nThe ACME launch is in Q3, says example.com.\nEnd'
    const h = textHit('a.md', text, text.toLowerCase(), ['launch', 'acme'])!
    assert.equal(h.snippet, 'The ACME launch is in Q3, says example.com.')
    assert.equal(h.snippet!.slice(h.start, h.end), 'ACME')
    assert.equal(textHit('a.md', text, text.toLowerCase(), ['acme', 'missing']), null)
  })
})

describe('Excalidraw plugin files', () => {
  const scene = { type: 'excalidraw', version: 2, elements: [{ id: 'aB3dE5gH', type: 'text', text: 'Hello' }], appState: {}, files: {} }
  const md = (drawing: string): string =>
    `---\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n---\n# Excalidraw Data\n\n## Text Elements\nHello ^aB3dE5gH\n\n## Embedded Files\nf1a2b3c4d5: [[img/logo.png]]\n\n%%\n${drawing}\n%%`

  test('compressed-json: LZString base64 in lines of 256', () => {
    const packed = LZString.compressToBase64(JSON.stringify(scene))
    const lines = packed.match(/.{1,256}/g)!.join('\n\n')
    assert.equal(decompress(lines), JSON.stringify(scene))
    const d = parsePluginDrawing(md(`## Drawing\n\`\`\`compressed-json\n${lines}\n\`\`\`\n`))!
    assert.equal(d.compressed, true)
    assert.deepEqual(d.scene, scene)
    assert.deepEqual(d.embedded, { f1a2b3c4d5: 'img/logo.png' })
  })

  test('plain json', () => {
    const d = parsePluginDrawing(md(`## Drawing\n\`\`\`json\n${JSON.stringify(scene, null, 2)}\n\`\`\`\n`))!
    assert.equal(d.compressed, false)
    assert.deepEqual(d.scene.elements, scene.elements)
  })

  test('no drawing section', () => {
    assert.equal(parsePluginDrawing('# Just a note'), null)
    assert.equal(parsePluginDrawing(md('## Drawing\n```json\nnot json\n```\n')), null)
  })
})

describe('the path guard', () => {
  const root = join(tmp, 'vault')
  const outside = join(tmp, 'outside')
  mkdirSync(join(root, 'notes'), { recursive: true })
  mkdirSync(join(root, '.obsidian'), { recursive: true })
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(outside, 'secret.md'), 'secret')
  writeFileSync(join(root, 'notes', 'a.md'), 'a')
  symlinkSync(join(outside, 'secret.md'), join(root, 'notes', 'leak.md'))
  symlinkSync(outside, join(root, 'away'))
  symlinkSync(join(root, 'notes', 'a.md'), join(root, 'alias.md'))

  test('inside the vault', async () => {
    assert.deepEqual(await vaultPath(root, 'notes/a.md'), { abs: join(root, 'notes', 'a.md'), exists: true })
    assert.deepEqual(await vaultPath(root, 'notes/new.md'), { abs: join(root, 'notes', 'new.md'), exists: false })
    // A symlink to a file in the vault is that file.
    assert.deepEqual(await vaultPath(root, 'alias.md'), { abs: join(root, 'notes', 'a.md'), exists: true })
  })

  test('refused: symlinks out, a new file in a symlinked folder, dot folders, climbing out', async () => {
    for (const rel of ['notes/leak.md', 'away/secret.md', 'away/new.md', '.obsidian/app.json', '../outside/secret.md', '/etc/passwd'])
      await assert.rejects(vaultPath(root, rel), VaultRefused, rel)
    await assert.rejects(vaultPath(root, 'missing/new.md'), VaultRefused)
  })
})

describe('a vault on disk', () => {
  const root = join(tmp, 'live')
  put(root, 'Home.md', '---\ntags: [home]\n---\n# Home\nSee [[Plan]] and [[Ideas|ideas]].\n')
  put(root, 'Projects/Plan.md', '# Plan\nBack to [[Home]]. The ACME launch.\n')
  put(root, 'Projects/Board.excalidraw', '{}')
  put(root, 'img/logo.png', 'png')
  put(root, '.obsidian/workspace.json', '{}')
  put(root, '.trash/Old.md', '[[Plan]]')
  put(root, 'data.csv', 'a,b')
  const events: string[][] = []
  const v = new Vault(root, (p) => events.push(p), { watch: false })
  after(() => v.stop())

  test('lists notes, drawings and pictures, never dot folders', async () => {
    await v.start()
    const l = v.list()
    assert.deepEqual(l.files.map((f) => f.path).sort(), ['Home.md', 'Projects/Board.excalidraw', 'Projects/Plan.md', 'img/logo.png'])
    assert.deepEqual(l.dirs.sort(), ['Projects', 'img'])
  })

  test('backlinks and search', async () => {
    assert.deepEqual(await v.backlinks('Projects/Plan.md'), [{ path: 'Home.md', line: 'See [[Plan]] and [[Ideas|ideas]].' }])
    assert.deepEqual(await v.backlinks('Home.md'), [{ path: 'Projects/Plan.md', line: 'Back to [[Home]]. The ACME launch.' }])
    const s = await v.search('acme launch')
    assert.deepEqual(s.text.map((h) => h.path), ['Projects/Plan.md'])
    assert.deepEqual((await v.search('plan')).names[0].path, 'Projects/Plan.md')
  })

  test('a note written on disk is picked up by a rescan; a new one changes what a name resolves to', async () => {
    put(root, 'Ideas.md', '# Ideas\n')
    v.touch('')
    assert.deepEqual(await v.flush(), ['Ideas.md'])
    assert.deepEqual(await v.backlinks('Ideas.md'), [{ path: 'Home.md', line: 'See [[Plan]] and [[Ideas|ideas]].' }])
    put(root, 'Plan.md', '# A shorter Plan\n')
    v.touch('')
    await v.flush()
    assert.deepEqual(await v.backlinks('Projects/Plan.md'), [])
    assert.equal((await v.backlinks('Plan.md'))[0].path, 'Home.md')
  })

  test('save: atomic, no temp file left, conflict when the disk changed', async () => {
    const r = await v.read('Projects/Plan.md')
    assert.equal(r.kind, 'text')
    if (r.kind !== 'text') return
    const saved = await v.write('Projects/Plan.md', '# Plan\nEdited.\n', r.mtime)
    assert.ok(saved.ok)
    assert.equal(readFileSync(join(root, 'Projects/Plan.md'), 'utf8'), '# Plan\nEdited.\n')
    assert.deepEqual(readdirSync(join(root, 'Projects')).filter((n) => n.startsWith('.')), [])
    // An agent writes the note after it was loaded.
    writeFileSync(join(root, 'Projects/Plan.md'), '# Plan\nFrom the agent.\n')
    utimesSync(join(root, 'Projects/Plan.md'), new Date(), new Date(Date.now() + 5000))
    const c = await v.write('Projects/Plan.md', '# Plan\nMine.\n', saved.ok ? saved.mtime : 0)
    assert.equal(c.ok, false)
    assert.equal(!c.ok && c.text, '# Plan\nFrom the agent.\n')
    assert.equal(readFileSync(join(root, 'Projects/Plan.md'), 'utf8'), '# Plan\nFrom the agent.\n')
    // Keep mine: no base.
    assert.ok((await v.write('Projects/Plan.md', '# Plan\nMine.\n', null)).ok)
    assert.equal(readFileSync(join(root, 'Projects/Plan.md'), 'utf8'), '# Plan\nMine.\n')
  })

  test('refuses to save pictures, plugin drawings and dot folders', async () => {
    await assert.rejects(v.write('img/logo.png', 'x', null), VaultRefused)
    await assert.rejects(v.write('Sketch.excalidraw.md', 'x', null), VaultRefused)
    await assert.rejects(v.write('.obsidian/x.md', 'x', null), VaultRefused)
  })

  test('new notes and drawings never overwrite', async () => {
    assert.equal(await v.create('Projects', 'Plan', 'note'), 'Projects/Plan 1.md')
    assert.equal(await v.create('', 'Flow', 'drawing'), 'Flow.excalidraw')
    assert.equal(await v.create('', 'Flow', 'drawing'), 'Flow 1.excalidraw')
    assert.equal(JSON.parse(readFileSync(join(root, 'Flow.excalidraw'), 'utf8')).type, 'excalidraw')
    assert.equal(readFileSync(join(root, 'Projects/Plan.md'), 'utf8'), '# Plan\nMine.\n')
    await assert.rejects(v.create('.obsidian', 'x', 'note'), VaultRefused)
  })

  test('a deleted folder drops its files', async () => {
    rmSync(join(root, 'img'), { recursive: true })
    v.touch('img')
    assert.deepEqual(await v.flush(), ['img/logo.png'])
    assert.ok(!v.list().dirs.includes('img'))
  })
})

describe('the watcher', () => {
  test('a write on disk reaches emit without a call', async () => {
    const root = join(tmp, 'watched')
    put(root, 'Notes/A.md', '# A\n')
    let got: string[] = []
    const v = new Vault(root, (p) => (got = got.concat(p)))
    await v.start()
    put(root, 'Notes/B.md', '# B links [[A]]\n')
    put(root, 'New/C.md', '# C\n')
    for (let i = 0; i < 50 && !(got.includes('Notes/B.md') && got.includes('New/C.md')); i++) await new Promise((r) => setTimeout(r, 40))
    // A folder that appears is watched too.
    put(root, 'New/D.md', '# D\n')
    for (let i = 0; i < 50 && !got.includes('New/D.md'); i++) await new Promise((r) => setTimeout(r, 40))
    v.stop()
    assert.ok(got.includes('Notes/B.md'), got.join(' '))
    assert.ok(got.includes('New/C.md'), got.join(' '))
    assert.ok(got.includes('New/D.md'), got.join(' '))
    assert.deepEqual(await v.backlinks('Notes/A.md'), [{ path: 'Notes/B.md', line: '# B links [[A]]' }])
  })
})

describe('the demo vault fixture', () => {
  const root = join(import.meta.dirname, 'fixtures', 'vault')
  test('every link resolves except the one meant to be missing; the plugin drawing reads', async () => {
    const v = new Vault(root, () => {}, { watch: false })
    await v.start()
    const files = v.list().files.map((f) => f.path)
    const idx = linkIndex(files)
    const missing: string[] = []
    for (const p of files.filter((f) => vaultKind(f) === 'note'))
      for (const l of findLinks(readFileSync(join(root, p), 'utf8'))) if (!resolveLink(l.target, p, idx)) missing.push(l.target)
    assert.deepEqual([...new Set(missing)], ['Vendor contract'])
    assert.deepEqual((await v.backlinks('Projects/ACME Launch.md')).map((b) => b.path), [
      'Archive/2025/Old launch.md',
      'Home.md',
      'Meetings/Meeting 2026-12-01.md',
      'Ops/Runbook.md'
    ])
    const d = parsePluginDrawing(readFileSync(join(root, 'Ideas/Pricing Sketch.excalidraw.md'), 'utf8'))
    assert.equal(d?.compressed, true)
    assert.equal(d?.scene.elements?.length, 5)
    v.stop()
  })
})
