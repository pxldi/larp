// The GitLab connection: its address in forge.json, its token in forge-secrets.json as safeStorage ciphertext.
// Without a keyring behind safeStorage (Linux "basic_text") nothing would be encrypted for real, so the token
// then stays in memory until wusel quits and nothing is written. No electron import: the crypto is passed in,
// so node --test checks what reaches the disk.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { GitlabInfo } from '../../../shared/forge.mts'

/** safeStorage when it encrypts for real, else null. */
export interface Crypt {
  encrypt(plain: string): Buffer
  decrypt(cipher: Buffer): string
}

interface Config {
  gitlab?: { url: string; user: string | null }
}

async function writeAtomic(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  await writeFile(tmp, text, { mode: 0o600 })
  await rename(tmp, path)
}

const readJson = async <T,>(path: string): Promise<T | null> => {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return null
  }
}

export class ForgeTokens {
  private memory: string | null = null
  private cache: { url: string; user: string | null; token: string | null; stored: GitlabInfo['stored'] } | null = null

  private dir: string
  private crypt: () => Crypt | null

  /** `crypt` is read on every use: a keyring may come up after the app started. */
  constructor(dir: string, crypt: () => Crypt | null) {
    this.dir = dir
    this.crypt = crypt
  }

  private get configPath(): string {
    return join(this.dir, 'forge.json')
  }

  private get secretPath(): string {
    return join(this.dir, 'forge-secrets.json')
  }

  /** The address, the user it last tested as, and where the token is. Never the token. */
  async info(): Promise<GitlabInfo> {
    const c = await this.load()
    return { url: c.url, user: c.user, stored: c.stored }
  }

  /** The token, for main's own requests only. */
  async token(): Promise<string | null> {
    return (await this.load()).token
  }

  async url(): Promise<string | null> {
    return (await this.load()).url
  }

  private async load(): Promise<{ url: string | null; user: string | null; token: string | null; stored: GitlabInfo['stored'] }> {
    if (this.cache) return this.cache
    const cfg = (await readJson<Config>(this.configPath)) ?? {}
    if (!cfg.gitlab?.url) return { url: null, user: null, token: null, stored: null }
    let token: string | null = null
    let stored: GitlabInfo['stored'] = null
    if (this.memory) {
      token = this.memory
      stored = 'memory'
    } else {
      const sec = await readJson<{ gitlab?: string }>(this.secretPath)
      const c = this.crypt()
      if (sec?.gitlab && c) {
        try {
          token = c.decrypt(Buffer.from(sec.gitlab, 'base64'))
          stored = 'keyring'
        } catch {
          token = null
        }
      }
    }
    this.cache = { url: cfg.gitlab.url, user: cfg.gitlab.user ?? null, token, stored }
    return this.cache
  }

  /** Keep the address and the token: encrypted on disk with a keyring, in memory without one. */
  async set(url: string, token: string, user: string | null): Promise<GitlabInfo> {
    const c = this.crypt()
    await writeAtomic(this.configPath, JSON.stringify({ gitlab: { url, user } } satisfies Config, null, 2))
    if (c) {
      this.memory = null
      await writeAtomic(this.secretPath, JSON.stringify({ gitlab: c.encrypt(token).toString('base64') }))
    } else {
      this.memory = token
      await rm(this.secretPath, { force: true })
    }
    this.cache = null
    return this.info()
  }

  async remove(): Promise<GitlabInfo> {
    this.memory = null
    this.cache = null
    await rm(this.secretPath, { force: true })
    await rm(this.configPath, { force: true })
    return this.info()
  }
}
