// The vault side panel's files, in the main process: one folder of Markdown notes and drawings (an Obsidian
// vault), indexed in memory for the tree, search and backlinks, and watched so a note an agent writes shows at
// once. Every path the renderer names goes through vaultPath(): it must lie in the vault after symlinks are
// resolved, and no dot folder (.obsidian, .git, .trash) is read or written. No electron import, so node --test
// loads it.
import { randomBytes } from 'node:crypto'
import { type FSWatcher, watch } from 'node:fs'
import { readdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, normalize } from 'node:path'
import { filterPaths } from '../../shared/tree.mts'
import {
  cleanName,
  EMPTY_DRAWING,
  findLinks,
  type FoundLink,
  isHidden,
  linkIndex,
  type LinkIndex,
  queryTerms,
  resolveLink,
  textHit,
  validRel,
  type VaultBacklink,
  type VaultEntry,
  type VaultFile,
  vaultKind,
  type VaultList,
  type VaultSave,
  type VaultSearch
} from '../../shared/vault.mts'
import { IMAGE_MIME } from '../../shared/files.mts'
import { inside } from './files.mts'

/** Notes above this are listed but not read into the index or the panel. */
export const NOTE_MAX = 5_000_000
export const IMAGE_MAX = 20_000_000
/** The walk stops here: a vault set to a huge folder by mistake must not take the app down. */
export const FILES_MAX = 20_000
const SETTLE_MS = 80

export class VaultRefused extends Error {}

/**
 * The absolute real path of `rel` in the vault at `root`. `rel` must pass validRel (relative, no `..`, no dot
 * segment). The file's real path, symlinks resolved, must lie in the vault's real path. A path that does not
 * exist yet (a new note) is judged by its folder's real path. Throws VaultRefused otherwise.
 */
export async function vaultPath(root: string, rel: unknown): Promise<{ abs: string; exists: boolean }> {
  if (!validRel(rel)) throw new VaultRefused('Not a path in the vault.')
  const top = await realpath(root).catch(() => null)
  if (!top) throw new VaultRefused('The vault folder does not exist.')
  const abs = join(top, ...rel.split('/'))
  const real = await realpath(abs).catch(() => null)
  if (real) {
    if (!inside(top, real) || real === top) throw new VaultRefused('This path leads out of the vault.')
    return { abs: real, exists: true }
  }
  const dir = await realpath(dirname(abs)).catch(() => null)
  if (!dir) throw new VaultRefused('No such folder in the vault.')
  if (!inside(top, dir)) throw new VaultRefused('This path leads out of the vault.')
  return { abs: join(dir, basename(abs)), exists: false }
}

/** The vault folder as typed in Settings: `~` expanded, absolute, no trailing slash. Null when it is not usable. */
export function rootPath(typed: string, home = homedir()): string | null {
  const t = typed.trim().replace(/^~(?=\/|$)/, home)
  if (!t || !isAbsolute(t)) return null
  const n = normalize(t).replace(/(.)\/+$/, '$1')
  return n === '/' ? null : n
}

interface Entry extends VaultEntry {
  text?: string
  lower?: string
  links?: FoundLink[]
}

const parentOf = (rel: string): string => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '')

/**
 * One vault: its files indexed in memory, and a watcher on each of its folders (not on dot folders). A change in
 * a folder rescans that folder alone; the paths that changed go to `emit`.
 */
export class Vault {
  private top: string | null = null
  private files = new Map<string, Entry>()
  private dirs = new Set<string>()
  private watchers = new Map<string, FSWatcher>()
  private dirty = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private started: Promise<void> | null = null
  private truncated = false
  private links: LinkIndex | null = null
  /** Every note's incoming links, built once per link index (any change to the vault makes a new one). */
  private incoming: { of: LinkIndex; map: Map<string, VaultBacklink[]> } | null = null
  private stopped = false

  readonly root: string
  private emit: (paths: string[]) => void
  private opts: { watch?: boolean; maxFiles?: number }

  constructor(root: string, emit: (paths: string[]) => void, opts: { watch?: boolean; maxFiles?: number } = {}) {
    this.root = root
    this.emit = emit
    this.opts = opts
  }

  /** Index the vault and start watching it; the first call does the work, later ones wait for it. */
  start(): Promise<void> {
    this.started ??= (async () => {
      this.top = await realpath(this.root)
      const st = await stat(this.top)
      if (!st.isDirectory()) throw new Error('The vault is not a folder.')
      await this.scan('', true)
    })()
    return this.started
  }

  stop(): void {
    this.stopped = true
    for (const w of this.watchers.values()) w.close()
    this.watchers.clear()
    if (this.timer) clearTimeout(this.timer)
  }

  list(): VaultList {
    return {
      root: this.root,
      files: [...this.files.values()].map(({ path, kind, mtime, size }) => ({ path, kind, mtime, size })),
      dirs: [...this.dirs].filter(Boolean),
      truncated: this.truncated
    }
  }

  private watchDir(rel: string): void {
    if (this.opts.watch === false || this.watchers.has(rel) || this.stopped || !this.top) return
    try {
      const w = watch(join(this.top, rel), { persistent: false }, () => this.touch(rel))
      w.on('error', () => {
        w.close()
        if (this.watchers.get(rel) === w) this.watchers.delete(rel)
        this.touch(parentOf(rel))
      })
      this.watchers.set(rel, w)
    } catch {
      /* the folder went away between the listing and now */
    }
  }

  /** A folder changed: rescan it once things have settled. */
  touch(rel: string): void {
    this.dirty.add(rel)
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, SETTLE_MS)
  }

  /** Rescan every touched folder now. Tests call it instead of waiting for the timer. */
  async flush(): Promise<string[]> {
    const dirs = [...this.dirty]
    this.dirty.clear()
    const changed: string[] = []
    for (const d of dirs) changed.push(...(await this.scan(d, false)))
    if (changed.length) {
      this.links = null
      this.emit([...new Set(changed)])
    }
    return changed
  }

  /**
   * List one folder and bring the index in line with it. `deep` walks every folder below (the first index, a
   * folder that appeared). Answers with the paths that were added, changed or removed.
   */
  private async scan(dir: string, deep: boolean): Promise<string[]> {
    if (!this.top || this.stopped) return []
    const changed: string[] = []
    const abs = join(this.top, dir)
    const items = await readdir(abs, { withFileTypes: true }).catch(() => null)
    if (!items) {
      // The folder is gone: everything under it goes too.
      changed.push(...this.dropDir(dir))
      return changed
    }
    this.dirs.add(dir)
    this.watchDir(dir)
    const seenFiles = new Set<string>()
    const seenDirs = new Set<string>()
    for (const it of items) {
      // Dot folders and files are Obsidian's, git's or a save's temp file; symlinks are not followed.
      if (it.name.startsWith('.') || it.isSymbolicLink()) continue
      const rel = dir ? `${dir}/${it.name}` : it.name
      if (it.isDirectory()) {
        seenDirs.add(rel)
        if (deep || !this.dirs.has(rel)) changed.push(...(await this.scan(rel, true)))
        continue
      }
      if (!it.isFile()) continue
      const kind = vaultKind(rel)
      if (!kind) continue
      seenFiles.add(rel)
      const was = this.files.get(rel)
      if (!was && this.files.size >= (this.opts.maxFiles ?? FILES_MAX)) {
        this.truncated = true
        continue
      }
      const st = await stat(join(abs, it.name)).catch(() => null)
      if (!st) continue
      if (was && was.mtime === st.mtimeMs && was.size === st.size) continue
      await this.load(rel, kind, st.mtimeMs, st.size)
      changed.push(rel)
    }
    for (const [p] of this.files) if (parentOf(p) === dir && !seenFiles.has(p) && this.files.delete(p)) changed.push(p)
    for (const d of [...this.dirs]) if (d && parentOf(d) === dir && !seenDirs.has(d)) changed.push(...this.dropDir(d))
    return changed
  }

  private async load(rel: string, kind: VaultEntry['kind'], mtime: number, size: number, text?: string): Promise<void> {
    const e: Entry = { path: rel, kind, mtime, size }
    if (kind === 'note' && size <= NOTE_MAX && this.top) {
      const t = text ?? (await readFile(join(this.top, rel), 'utf8').catch(() => null))
      if (t !== null) {
        e.text = t
        e.lower = t.toLowerCase()
        e.links = findLinks(t)
      }
    }
    this.files.set(rel, e)
  }

  private dropDir(dir: string): string[] {
    const gone: string[] = []
    for (const p of [...this.files.keys()]) if (p.startsWith(`${dir}/`) || (!dir && p)) gone.push(p)
    for (const p of gone) this.files.delete(p)
    for (const d of [...this.dirs])
      if (d === dir || d.startsWith(`${dir}/`)) {
        this.dirs.delete(d)
        this.watchers.get(d)?.close()
        this.watchers.delete(d)
      }
    return gone
  }

  private index(): LinkIndex {
    this.links ??= linkIndex(this.files.keys())
    return this.links
  }

  async read(rel: unknown): Promise<VaultFile> {
    await this.start()
    const path = String(rel)
    const at = await vaultPath(this.root, rel).catch((e: Error) => e)
    if (at instanceof Error) return { kind: 'refused', path, reason: at.message }
    const kind = vaultKind(path)
    if (!at.exists) return { kind: 'missing', path, reason: 'No such file in the vault.' }
    const st = await stat(at.abs).catch(() => null)
    if (!st?.isFile()) return { kind: 'missing', path, reason: 'No such file in the vault.' }
    if (!kind) return { kind: 'refused', path, reason: 'The vault panel does not show this kind of file.' }
    if (kind === 'image') {
      if (st.size > IMAGE_MAX) return { kind: 'too-large', path, reason: 'This picture is too large to show here.' }
      const ext = path.split('.').pop()!.toLowerCase()
      const bytes = await readFile(at.abs)
      return { kind: 'image', path, url: `data:${IMAGE_MIME[ext] ?? 'application/octet-stream'};base64,${bytes.toString('base64')}`, mtime: st.mtimeMs }
    }
    if (st.size > NOTE_MAX) return { kind: 'too-large', path, reason: 'This file is too large to show here.' }
    return { kind: 'text', path, text: await readFile(at.abs, 'utf8'), mtime: st.mtimeMs }
  }

  /**
   * Save a note or a drawing: written to a dot-named temp file in the same folder, then renamed over the old one,
   * so a reader (Obsidian, livesync, an agent) never sees half a file. With `base` (the mtime the text was loaded
   * at) it refuses when the file changed on disk since, unless the disk already holds the same text.
   */
  async write(rel: unknown, text: unknown, base: unknown): Promise<VaultSave> {
    await this.start()
    if (typeof text !== 'string') throw new VaultRefused('Nothing to save.')
    const kind = vaultKind(String(rel))
    if (kind !== 'note' && kind !== 'drawing') throw new VaultRefused('Only notes (.md) and drawings (.excalidraw) can be saved here.')
    const at = await vaultPath(this.root, rel)
    const path = rel as string
    const st = at.exists ? await stat(at.abs).catch(() => null) : null
    if (typeof base === 'number') {
      if (!st) return { ok: false, conflict: true, mtime: null, text: null }
      if (st.mtimeMs !== base) {
        const disk = await readFile(at.abs, 'utf8').catch(() => null)
        if (disk !== text) return { ok: false, conflict: true, mtime: st.mtimeMs, text: disk }
        return { ok: true, mtime: st.mtimeMs }
      }
    }
    const tmp = join(dirname(at.abs), `.${basename(at.abs)}.${randomBytes(4).toString('hex')}.larp-tmp`)
    try {
      await writeFile(tmp, text, { flag: 'wx', mode: st ? st.mode & 0o777 : 0o644 })
      await rename(tmp, at.abs)
    } catch (e) {
      await unlink(tmp).catch(() => {})
      throw e
    }
    const now = await stat(at.abs)
    await this.load(path, kind, now.mtimeMs, now.size, text)
    this.links = null
    this.emit([path])
    return { ok: true, mtime: now.mtimeMs }
  }

  /** A new empty note or drawing in `dir`, named `name` (then `name 1`, `name 2` … when taken). Never overwrites. */
  async create(dir: unknown, name: unknown, kind: unknown): Promise<string> {
    await this.start()
    if (kind !== 'note' && kind !== 'drawing') throw new VaultRefused('A new file is a note or a drawing.')
    if (dir !== '' && !validRel(dir)) throw new VaultRefused('Not a folder in the vault.')
    const base = cleanName(String(name ?? '')) || 'Untitled'
    const ext = kind === 'note' ? '.md' : '.excalidraw'
    for (let n = 0; n < 100; n++) {
      const file = `${base}${n ? ` ${n}` : ''}${ext}`
      const rel = dir ? `${dir}/${file}` : file
      const at = await vaultPath(this.root, rel)
      if (at.exists) continue
      try {
        await writeFile(at.abs, kind === 'note' ? '' : EMPTY_DRAWING, { flag: 'wx' })
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue
        throw e
      }
      const st = await stat(at.abs)
      await this.load(rel, kind, st.mtimeMs, st.size)
      this.links = null
      this.emit([rel])
      return rel
    }
    throw new VaultRefused('Every name like this one is taken.')
  }

  /** The notes that link to `rel`, each once, with the line of its first link. */
  async backlinks(rel: unknown): Promise<VaultBacklink[]> {
    await this.start()
    const idx = this.index()
    if (this.incoming?.of !== idx) {
      const map = new Map<string, VaultBacklink[]>()
      for (const e of this.files.values()) {
        if (!e.links?.length) continue
        let lines: string[] | null = null
        const seen = new Set<string>()
        for (const l of e.links) {
          const to = resolveLink(l.target, e.path, idx)
          if (!to || to === e.path || seen.has(to)) continue
          seen.add(to)
          lines ??= e.text!.split('\n')
          const line = (lines[l.line] ?? '').trim().slice(0, 240)
          const list = map.get(to)
          if (list) list.push({ path: e.path, line })
          else map.set(to, [{ path: e.path, line }])
        }
      }
      this.incoming = { of: idx, map }
    }
    return [...(this.incoming.map.get(String(rel)) ?? [])].sort((a, b) => (a.path < b.path ? -1 : 1))
  }

  /** File names (fuzzy, best first) and full text (every word, most matches first). */
  async search(q: unknown, limit = 50): Promise<VaultSearch> {
    await this.start()
    const query = String(q ?? '').trim()
    if (!query) return { names: [], text: [], textTotal: 0 }
    const names = filterPaths([...this.files.keys()], query, limit).hits.map((h) => ({ path: h.path, at: h.at }))
    const terms = queryTerms(query)
    const hits: { hit: ReturnType<typeof textHit>; n: number; mtime: number }[] = []
    for (const e of this.files.values()) {
      if (!e.lower) continue
      const hit = textHit(e.path, e.text!, e.lower, terms)
      if (!hit) continue
      hits.push({ hit, n: e.lower.split(terms[0]).length - 1, mtime: e.mtime })
    }
    hits.sort((a, b) => b.n - a.n || b.mtime - a.mtime)
    return { names, text: hits.slice(0, limit).map((h) => h.hit!), textTotal: hits.length }
  }

  /** Whether the index holds a file (tests). */
  has(rel: string): boolean {
    return this.files.has(rel) && !isHidden(rel)
  }
}

/** The `obsidian://` address that opens a file of the vault in Obsidian. */
export const obsidianUrl = (abs: string): string => `obsidian://open?path=${encodeURIComponent(abs)}`
