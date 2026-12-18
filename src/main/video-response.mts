import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'

const types: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ogv': 'video/ogg'
}

export function videoRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header)
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  return start <= end && start < size ? { start, end } : null
}

// Chromium requests individual byte ranges when seeking through a local clip.
export async function videoResponse(path: string, request: Request): Promise<Response> {
  const type = types[extname(path).toLowerCase()]
  const file = type && await stat(path).catch(() => null)
  if (!file || !file.isFile()) return new Response(null, { status: 404 })
  const size = file.size
  const headers = new Headers({ 'Content-Type': type, 'Accept-Ranges': 'bytes' })
  const range = request.headers.get('range')
  const part = range ? videoRange(range, size) : null
  if (range && !part) {
    headers.set('Content-Range', `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }
  if (part) headers.set('Content-Range', `bytes ${part.start}-${part.end}/${size}`)
  headers.set('Content-Length', String(part ? part.end - part.start + 1 : size))
  const body = request.method === 'HEAD' || !size ? null
    : Readable.toWeb(createReadStream(path, { ...part, signal: request.signal })) as ReadableStream<Uint8Array>
  return new Response(body, { status: part ? 206 : 200, headers })
}
