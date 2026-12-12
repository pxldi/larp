// sessions.json (and projects.json): written whole to a temporary file and renamed over the old one, one write at a time, so a reader
// (the daemon after a restart or a crash) never sees half a file. A list that cannot be read is moved aside and
// kept, instead of being replaced by an empty one on the next save.
import { renameSync, writeFileSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { replaceFile } from '../shared/replace-file.mts'

export class Registry<T> {
  private chain: Promise<void> = Promise.resolve()
  private queued = false
  private closed = false

  private readonly path: string
  private readonly snapshot: () => T[]
  private readonly parse: (v: unknown) => T[]

  /** `parse` checks what was read and throws when it is not a list of T; that counts as a broken file. */
  constructor(path: string, snapshot: () => T[], parse: (v: unknown) => T[] = (v) => v as T[]) {
    this.path = path
    this.snapshot = snapshot
    this.parse = parse
  }

  /** Read the list. A missing file is an empty list; a broken one is moved to `<path>.broken-<time>` and logged. */
  async load(): Promise<T[]> {
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch {
      return []
    }
    try {
      return this.parse(JSON.parse(text))
    } catch (e) {
      const aside = `${this.path}.broken-${Date.now()}`
      await rename(this.path, aside).catch(() => {})
      console.error(`larp: ${this.path} could not be read (${(e as Error).message}); kept as ${aside}`)
      return []
    }
  }

  /** Save soon. Calls that come while a write runs share the next one, which writes the list as it is then. */
  save(): Promise<void> {
    if (this.closed) return this.chain
    if (this.queued) return this.chain
    this.queued = true
    this.chain = this.chain.then(async () => {
      this.queued = false
      if (this.closed) return
      const tmp = `${this.path}.tmp-${process.pid}`
      await writeFile(tmp, JSON.stringify(this.snapshot(), null, 2))
      // close() wrote a newer list while this one was on its way: this one must not land on top of it.
      if (this.closed) return void (await rm(tmp, { force: true }))
      await replaceFile(tmp, this.path)
    }).catch((e) => console.error(`larp: could not save ${this.path}: ${(e as Error).message}`))
    return this.chain
  }

  /** The last save, now and synchronously, at shutdown; writes still queued are dropped, as this one is newer. */
  close(): void {
    this.closed = true
    const tmp = `${this.path}.tmp-${process.pid}-final`
    writeFileSync(tmp, JSON.stringify(this.snapshot(), null, 2))
    renameSync(tmp, this.path)
  }
}
