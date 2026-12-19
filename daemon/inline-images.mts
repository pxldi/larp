// Pictures that sit inside a transcript as data URLs, kept for a while so a page client can fetch each one over HTTP.
import { createHash } from 'node:crypto'
import { VIEWABLE } from '../shared/media.mts'

const MAX_BYTES = 128 * 1024 * 1024
const PREFIX = 'inline:'

export class InlineImages {
  /** Oldest first; a read or a repeated write moves an entry to the end. */
  private readonly kept = new Map<string, { mime: string; bytes: Buffer }>()
  private size = 0
  private readonly max: number

  constructor(max = MAX_BYTES) {
    this.max = max
  }

  /** Keeps the picture and returns the `ref` for `GET /sessions/:id/media`; '' for what no client can show. */
  keep(session: string, dataUrl: string): string {
    const comma = dataUrl.indexOf(',')
    const mime = /^data:([^;,]+);base64$/.exec(dataUrl.slice(0, comma))?.[1] ?? ''
    if (!VIEWABLE.test(mime)) return ''
    const ref = `${PREFIX}${createHash('sha1').update(dataUrl).digest('hex')}`
    const key = `${session}/${ref}`
    const bytes = this.kept.get(key)?.bytes ?? Buffer.from(dataUrl.slice(comma + 1), 'base64')
    this.drop(key)
    this.kept.set(key, { mime, bytes })
    this.size += bytes.length
    for (const old of this.kept.keys()) {
      if (this.size <= this.max || old === key) break
      this.drop(old)
    }
    return ref
  }

  /** A picture of this session; null when it is gone or belongs to another one. */
  get(session: string, ref: string): { mime: string; bytes: Buffer } | null {
    const key = `${session}/${ref}`
    const found = this.kept.get(key)
    if (!found) return null
    this.kept.delete(key)
    this.kept.set(key, found)
    return found
  }

  static is(ref: string): boolean {
    return ref.startsWith(PREFIX)
  }

  forget(session: string): void {
    for (const key of [...this.kept.keys()]) if (key.startsWith(`${session}/`)) this.drop(key)
  }

  private drop(key: string): void {
    const had = this.kept.get(key)
    if (!had) return
    this.size -= had.bytes.length
    this.kept.delete(key)
  }
}
