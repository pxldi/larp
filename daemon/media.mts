// Daemon-owned media upload and authenticated range-streaming for session images and video clips.
import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join } from 'node:path'
import { STATE } from './state.mts'

export const MEDIA_MAX_BYTES = 20 * 1024 * 1024

export const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif'
}

export const VIDEO_MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg'
}

const UPLOAD_EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp'
}

export function mediaMimeForPath(path: string): string | null {
  const ext = extname(path).toLowerCase()
  return IMAGE_MIME_BY_EXT[ext] ?? VIDEO_MIME_BY_EXT[ext] ?? null
}

export function parseByteRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim())
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end && start < size ? { start, end } : null
}

/** Save an uploaded image into the daemon's state images folder and return its daemon-local absolute path. */
export async function saveUploadedImage(
  bytes: Buffer,
  mime: string,
  dir = join(STATE, 'images')
): Promise<{ path: string; mime: string; size: number }> {
  const cleanMime = mime.split(';')[0].trim().toLowerCase()
  const ext = UPLOAD_EXT_BY_MIME[cleanMime]
  if (!ext) throw new Error(`unsupported image type: ${cleanMime || 'unknown'}`)
  if (!bytes.length) throw new Error('image data is empty')
  if (bytes.length > MEDIA_MAX_BYTES) throw new Error(`image exceeds ${MEDIA_MAX_BYTES / (1024 * 1024)} MiB limit`)
  await mkdir(dir, { recursive: true })
  const path = join(dir, `${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}.${ext}`)
  await writeFile(path, bytes)
  return { path, mime: cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime, size: bytes.length }
}

/** Read raw request body bytes with an upper bound. */
export async function readBodyBytes(req: IncomingMessage, maxBytes = MEDIA_MAX_BYTES): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) throw new Error(`payload exceeds ${maxBytes / (1024 * 1024)} MiB limit`)
    chunks.push(buf)
  }
  return Buffer.concat(chunks, total)
}

/** Stream an image or video file over HTTP with byte-range seeking support. */
export async function streamMediaFile(filePath: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const mime = mediaMimeForPath(filePath)
  const st = mime ? await stat(filePath).catch(() => null) : null
  if (!mime || !st || !st.isFile()) {
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'media file not found' }))
    return
  }
  const size = st.size
  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : null
  const part = rangeHeader ? parseByteRange(rangeHeader, size) : null
  if (rangeHeader && !part) {
    res.writeHead(416, { 'content-range': `bytes */${size}`, 'accept-ranges': 'bytes' })
    res.end()
    return
  }
  const headers: Record<string, string | number> = {
    'content-type': mime,
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=60',
    'content-length': part ? part.end - part.start + 1 : size
  }
  if (part) headers['content-range'] = `bytes ${part.start}-${part.end}/${size}`
  res.writeHead(part ? 206 : 200, headers)
  if (req.method === 'HEAD' || size === 0) {
    res.end()
    return
  }
  const stream = createReadStream(filePath, part ? { start: part.start, end: part.end } : undefined)
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500)
    res.destroy()
  })
  res.on('close', () => stream.destroy())
  stream.pipe(res)
}
