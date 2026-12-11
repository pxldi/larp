// The size of a picture before it has loaded, so its place in the chat is kept and nothing below it jumps when it
// shows. Pictures in a transcript are data: URLs, whose header says the size; any other picture's size is known
// once it has loaded here (a chat that mounts again).

export type Size = { w: number; h: number }

const known = new Map<string, Size | null>()
const MAX = 400

function keep(src: string, s: Size | null): void {
  if (known.size >= MAX) known.delete(known.keys().next().value!)
  known.set(src, s)
}

/** Width and height from the first bytes of a PNG, GIF, JPEG or WebP; null for anything else. */
export function sizeFromBytes(b: Uint8Array): Size | null {
  const u16 = (i: number): number => (b[i] << 8) | b[i + 1]
  const le16 = (i: number): number => b[i] | (b[i + 1] << 8)
  const u32 = (i: number): number => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { w: u32(16), h: u32(20) }
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { w: le16(6), h: le16(8) }
  if (b.length >= 30 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') {
    const kind = String.fromCharCode(...b.slice(12, 16))
    if (kind === 'VP8 ') return { w: le16(26) & 0x3fff, h: le16(28) & 0x3fff }
    if (kind === 'VP8L') {
      const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)
      return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }
    }
    if (kind === 'VP8X') return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) }
    return null
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // Walk the markers to the first start-of-frame; EXIF and other blocks before it are skipped by their length.
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null
      const m = b[i + 1]
      if (m === 0xff) {
        i++
        continue
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: u16(i + 7), h: u16(i + 5) }
      i += 2 + u16(i + 2)
    }
    return null
  }
  return null
}

/** The bytes at the start of a base64 data: URL (enough for any header above, EXIF included). */
function head(src: string, bytes = 65536): Uint8Array | null {
  const comma = src.indexOf(',')
  if (comma < 0 || !src.slice(0, comma).endsWith(';base64')) return null
  const chars = Math.min(src.length - comma - 1, Math.ceil(bytes / 3) * 4)
  try {
    const bin = atob(src.slice(comma + 1, comma + 1 + chars - (chars % 4)))
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/** The picture's size if it can be known now: from a data: URL's header or an earlier load. */
export function imageSize(src: string): Size | null {
  if (known.has(src)) return known.get(src) ?? null
  if (!src.startsWith('data:')) return null
  const b = head(src)
  const s = b ? sizeFromBytes(b) : null
  keep(src, s && s.w > 0 && s.h > 0 ? s : null)
  return known.get(src) ?? null
}

/** A picture that loaded: its size, for the next time it mounts. */
export function rememberSize(src: string, w: number, h: number): void {
  if (w > 0 && h > 0) keep(src, { w, h })
}
