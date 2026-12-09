// Ticket pictures and files: which attachment an image URL in ticket HTML points at, the order the viewer
// pages through, file sizes. Pure, so node --test runs it.
import type { Attachment } from './board.ts'

// Attachment URLs as the trackers write them into ticket HTML:
//   schnipsel  /api/v1/attachments/14/content
//   Jira       /rest/api/3/attachment/content/10010, /rest/api/2/attachment/thumbnail/10010,
//              /secure/attachment/10010/name.png, /secure/thumbnail/10010/name.png
const PATTERNS = [
  /^\/api\/v1\/attachments\/(\d+)\/content\/?$/,
  /^\/rest\/api\/[23]\/attachment\/(?:content|thumbnail)\/(\d+)\/?$/,
  /^\/secure\/(?:attachment|thumbnail)\/(\d+)(?:\/|$)/
]

/** The attachment id an image or link URL in ticket HTML points at, if it is a file of the tracker at `site`. */
export function attachmentIdIn(url: string | null | undefined, site: string): string | null {
  if (!url || !site) return null
  let u: URL
  try {
    u = new URL(url, site)
  } catch {
    return null
  }
  if (u.origin !== new URL(site).origin) return null
  for (const re of PATTERNS) {
    const m = u.pathname.match(re)
    if (m) return m[1]
  }
  return null
}

/**
 * The pictures of a ticket in the order the viewer pages through them: the cover, then the pictures in the
 * description, then the other picture attachments. Each attachment once, however often the ticket shows it.
 */
export function ticketImages(attachments: Attachment[], inline: string[] = []): Attachment[] {
  const byId = new Map(attachments.filter((a) => a.image).map((a) => [a.id, a]))
  const order = [...attachments.filter((a) => a.cover).map((a) => a.id), ...inline, ...byId.keys()]
  const seen = new Set<string>()
  const out: Attachment[] = []
  for (const id of order) {
    const a = byId.get(id)
    if (!a || seen.has(id)) continue
    seen.add(id)
    out.push(a)
  }
  return out
}

/** "812 B", "14 KB", "2.4 MB". */
export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1000) return `${bytes} B`
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`
  const mb = bytes / 1_000_000
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}

/** MIME types the viewer shows; the same set the trackers inline. */
export const VIEWABLE = /^image\/(png|jpeg|gif|webp)$/

/** A file name that is safe as the last part of a path. */
export function safeFileName(name: string, fallback = 'file'): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\x00-\x1f<>:"|?*]/g, '_').replace(/^\.+/, '').trim().slice(0, 120)
  return clean || fallback
}
