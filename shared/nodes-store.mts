// Persistent saved remote nodes store (~/.config/larp/nodes.json).
// Supports optional OS-keyring encryption callbacks (Electron safeStorage) while staying pure Node for CLI & tests.
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { SavedRemoteNode } from './nodes.mts'
import { configDir } from './paths.mts'
import { isTailscaleUrl, normalizeTailscaleUrl } from './remote.mts'
import { replaceFile } from './replace-file.mts'

export interface TokenCipher {
  encrypt(plain: string): string
  decrypt(enc: string): string
}

export interface DecryptedRemoteNode {
  id: string
  name: string
  url: string
  token: string
  addedAt: string
}

interface NodesFile {
  nodes: SavedRemoteNode[]
}

export const NODES_FILE = join(configDir(), 'nodes.json')

export class RemoteNodeStore {
  private readonly file: string
  private readonly cipher: TokenCipher | null
  private readonly allowLoopbackHttp: boolean
  private list: DecryptedRemoteNode[] = []

  constructor(opts: { file?: string; cipher?: TokenCipher | null; allowLoopbackHttp?: boolean } = {}) {
    this.file = opts.file ?? NODES_FILE
    this.cipher = opts.cipher ?? null
    this.allowLoopbackHttp = opts.allowLoopbackHttp === true
  }

  async load(): Promise<DecryptedRemoteNode[]> {
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as Partial<NodesFile>
      const out: DecryptedRemoteNode[] = []
      for (const item of Array.isArray(raw.nodes) ? raw.nodes : []) {
        if (!item || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.url !== 'string') continue
        if (!this.allowLoopbackHttp && !isTailscaleUrl(item.url)) continue
        let token: string | null = null
        if (typeof item.tokenEnc === 'string' && this.cipher) {
          try {
            token = this.cipher.decrypt(item.tokenEnc)
          } catch {
            token = null
          }
        }
        if (!token && typeof item.token === 'string' && item.token) token = item.token
        if (!token) continue
        out.push({
          id: item.id,
          name: item.name,
          url: this.allowLoopbackHttp ? item.url.replace(/\/+$/, '') : normalizeTailscaleUrl(item.url),
          token,
          addedAt: typeof item.addedAt === 'string' ? item.addedAt : new Date().toISOString()
        })
      }
      this.list = out
    } catch {
      this.list = []
    }
    return this.all()
  }

  all(): DecryptedRemoteNode[] {
    return this.list.map((n) => ({ ...n }))
  }

  find(ref: string): DecryptedRemoteNode | undefined {
    const q = ref.trim().toLowerCase()
    return this.list.find((n) => n.id.toLowerCase() === q || n.name.toLowerCase() === q)
  }

  async upsert(node: Omit<DecryptedRemoteNode, 'addedAt'> & { addedAt?: string }): Promise<DecryptedRemoteNode> {
    const cleanUrl = this.allowLoopbackHttp ? node.url.trim().replace(/\/+$/, '') : normalizeTailscaleUrl(node.url)
    const entry: DecryptedRemoteNode = {
      id: node.id,
      name: node.name.trim() || new URL(cleanUrl).hostname,
      url: cleanUrl,
      token: node.token,
      addedAt: node.addedAt ?? new Date().toISOString()
    }
    const i = this.list.findIndex((n) => n.id === entry.id || n.url === entry.url)
    if (i >= 0) this.list[i] = entry
    else this.list.push(entry)
    await this.save()
    return { ...entry }
  }

  async rename(id: string, name: string): Promise<DecryptedRemoteNode | null> {
    const found = this.list.find((n) => n.id === id)
    if (!found) return null
    const clean = name.trim().slice(0, 64)
    if (!clean) throw new Error('Node name cannot be empty')
    found.name = clean
    await this.save()
    return { ...found }
  }

  async remove(idOrName: string): Promise<DecryptedRemoteNode | null> {
    const found = this.find(idOrName)
    if (!found) return null
    this.list = this.list.filter((n) => n.id !== found.id)
    await this.save()
    return { ...found }
  }

  private async save(): Promise<void> {
    const nodes: SavedRemoteNode[] = this.list.map((n) => {
      if (this.cipher) {
        try {
          return { id: n.id, name: n.name, url: n.url, addedAt: n.addedAt, tokenEnc: this.cipher.encrypt(n.token) }
        } catch {
          /* fall back to mode-0600 plaintext file when keyring is unavailable */
        }
      }
      return { id: n.id, name: n.name, url: n.url, addedAt: n.addedAt, token: n.token }
    })
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.${randomUUID()}.tmp`
    await writeFile(tmp, JSON.stringify({ nodes }, null, 2))
    if (process.platform !== 'win32') await chmod(tmp, 0o600).catch(() => {})
    await replaceFile(tmp, this.file)
  }
}
