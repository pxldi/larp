import { mentionedPaths } from '../../../../shared/files.mts'
import type { TranscriptItem } from '../../../../shared/protocol.ts'
import { mediaOf, type Result } from '../../../../shared/session-tools.mts'

export type Picture = { src: string } | { path: string }
const cache = new WeakMap<TranscriptItem, Picture[]>()

// A streaming reply replaces its last item. Reuse earlier matches without retaining closed sessions.
function pictures(item: TranscriptItem): Picture[] {
  const cached = cache.get(item)
  if (cached) return cached
  const out: Picture[] = []
  if (item.k === 'user' || item.k === 'result') {
    for (const src of item.images ?? []) if (src) out.push({ src })
  }
  for (const path of mentionedPaths(item)) if (mediaOf(path) === 'image') out.push({ path })
  cache.set(item, out)
  return out
}

export function gallery(items: TranscriptItem[], results: Result[]): Picture[] {
  const entries = new Map<string, Picture>()
  for (const item of items) {
    for (const picture of pictures(item)) entries.set('src' in picture ? picture.src : picture.path, picture)
  }
  for (const result of results) {
    if (result.media === 'image' && result.path) entries.set(result.path, { path: result.path })
  }
  return [...entries.values()].reverse()
}

// Open local paths through the session's media checks. Avoid flooding IPC in a long conversation.
export async function resolveGallery(pictures: Picture[], load: (path: string) => Promise<string | null>, signal: AbortSignal): Promise<string[]> {
  const urls: (string | null)[] = []
  let next = 0
  async function worker(): Promise<void> {
    while (!signal.aborted && next < pictures.length) {
      const index = next++
      const picture = pictures[index]
      urls[index] = 'src' in picture ? picture.src : await load(picture.path).catch(() => null)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, pictures.length) }, worker))
  return [...new Set(urls.filter((url): url is string => !!url))]
}
