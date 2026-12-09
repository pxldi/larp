// Atlassian Document Format -> HTML for the ticket view. Jira's renderedFields go through its old wiki
// renderer, which reads a `*` inside inline code as bold, so wusel renders descriptions and comments from the
// ADF itself. Every text and attribute is escaped; URLs pass only when they are http(s) or mailto. The
// renderer's sanitize() still runs over the result.
//
// ADF names pictures and files by a media-service id, not by the attachment id that wusel loads them with.
// Those come from Jira's rendered HTML: the n-th file in the ADF is the n-th attachment there. When the two
// do not line up, or the ADF holds a node this module does not know, the rendered HTML is shown as before.
import { attachmentIdIn } from '../../../shared/media.mts'

/** One picture or file in Jira's rendered HTML. */
export interface MediaSlot {
  id: string
  /** Shown as a picture (an `<img>`, or a link around one); otherwise a link to the file. */
  image: boolean
  name: string
}

type Node = {
  type?: unknown
  text?: unknown
  attrs?: Record<string, unknown>
  marks?: unknown[]
  content?: unknown[]
}

class Unsupported extends Error {}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const unesc = (s: string): string =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

function int(v: unknown, min: number, max: number): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

/** An absolute http(s) or mailto URL, with site-relative paths resolved against the site; null for anything else. */
export function safeUrl(href: unknown, site: string): string | null {
  const h = str(href).trim()
  if (!h) return null
  let u: URL
  try {
    u = h.startsWith('/') && !h.startsWith('//') ? new URL(h, site) : new URL(h)
  } catch {
    return null
  }
  return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null
}

/** The attachments in Jira's rendered HTML in document order; a thumbnail inside a link to its file counts once. */
export function mediaSlots(html: string | null | undefined, site: string): MediaSlot[] {
  const out: MediaSlot[] = []
  if (!html) return out
  const attr = (tag: string, name: string): string => unesc(tag.match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i'))?.[1] ?? '')
  let link: MediaSlot | null = null
  for (const m of html.matchAll(/<(\/?)(a|img)\b[^>]*>/gi)) {
    const [tag, close, name] = m
    if (name.toLowerCase() === 'a') {
      if (close) {
        link = null
        continue
      }
      const id = attachmentIdIn(attr(tag, 'href'), site)
      link = id ? { id, image: false, name: attr(tag, 'data-attachment-name') || attr(tag, 'title') } : null
      if (link) out.push(link)
      continue
    }
    const id = attachmentIdIn(attr(tag, 'src'), site)
    // Inside a file link, the file's thumbnail makes it a picture; another image there (Jira's file icon) does not.
    if (link && id === link.id) {
      link.image = true
      link.name = attr(tag, 'alt') || link.name
    } else if (id && !link) out.push({ id, image: true, name: attr(tag, 'alt') })
  }
  return out
}

interface Ctx {
  site: string
  /** Throw on a node this module does not know (the caller then shows the rendered HTML). */
  strict: boolean
  /** Attachments for the file media nodes in order; null when there is no rendered HTML to take them from. */
  slots: MediaSlot[] | null
  next: number
}

const isNode = (v: unknown): v is Node => !!v && typeof v === 'object' && !Array.isArray(v)
const kids = (n: Node): Node[] => (Array.isArray(n.content) ? n.content.filter(isNode) : [])

/** Media nodes that point at a file of the tracker (and so need an attachment id). */
function fileMedia(n: Node, depth = 0): number {
  if (depth > 64) return 0
  const self = (n.type === 'media' || n.type === 'mediaInline') && n.attrs?.type !== 'external' ? 1 : 0
  return self + kids(n).reduce((s, k) => s + fileMedia(k, depth + 1), 0)
}

const PANELS = ['info', 'note', 'warning', 'success', 'error', 'tip', 'custom']
const STATUS_COLORS = ['neutral', 'purple', 'blue', 'red', 'yellow', 'green']

/** A ticket link of the site shows its key; any other card shows its URL. */
function cardText(url: string, site: string): string {
  const key = url.startsWith(`${site}/browse/`) ? url.slice(site.length + 8).match(/^([A-Z][A-Z0-9]+-\d+)$/)?.[1] : undefined
  return key ?? url
}

function link(url: unknown, c: Ctx): string {
  const href = safeUrl(url, c.site)
  return href ? `<a href="${esc(href)}">${esc(cardText(href, c.site))}</a>` : esc(str(url))
}

function emoji(a: Record<string, unknown>): string {
  if (str(a.text)) return str(a.text)
  const id = str(a.id)
  if (/^[0-9a-f]{2,6}(-[0-9a-f]{2,6})*$/i.test(id)) {
    try {
      return String.fromCodePoint(...id.split('-').map((h) => parseInt(h, 16)))
    } catch {
      /* not a code point: the short name below */
    }
  }
  return str(a.shortName)
}

function date(ts: unknown): string {
  const ms = Number(str(ts) || ts)
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)
}

function media(n: Node, c: Ctx): string {
  const a = n.attrs ?? {}
  const alt = str(a.alt)
  if (a.type === 'external') {
    const src = safeUrl(a.url, c.site)
    return src ? `<img src="${esc(src)}" alt="${esc(alt)}">` : ''
  }
  const slot = c.slots?.[c.next++]
  if (!slot) return `<span class="img-ph">${esc(alt || 'Attachment')}</span>`
  const url = `${c.site}/rest/api/3/attachment/content/${slot.id}`
  const name = alt || slot.name || 'Attachment'
  return slot.image ? `<img src="${esc(url)}" alt="${esc(name)}">` : `<a href="${esc(url)}">${esc(name)}</a>`
}

function text(n: Node, c: Ctx): string {
  let out = esc(str(n.text))
  const marks = (Array.isArray(n.marks) ? n.marks.filter(isNode) : []).map((m) => ({ type: str(m.type), attrs: m.attrs ?? {} }))
  const has = (t: string): boolean => marks.some((m) => m.type === t)
  if (has('code')) out = `<code>${out}</code>`
  if (has('em')) out = `<em>${out}</em>`
  if (has('strong')) out = `<strong>${out}</strong>`
  if (has('strike')) out = `<s>${out}</s>`
  if (has('underline')) out = `<u>${out}</u>`
  const sub = marks.find((m) => m.type === 'subsup')?.attrs.type
  if (sub === 'sub' || sub === 'sup') out = `<${sub}>${out}</${sub}>`
  const href = safeUrl(marks.find((m) => m.type === 'link')?.attrs.href, c.site)
  if (href) out = `<a href="${esc(href)}">${out}</a>`
  // Colours, alignment, indentation and annotations are left out; the text stays.
  return out
}

function render(n: Node, c: Ctx, depth: number): string {
  if (depth > 64) {
    if (c.strict) throw new Unsupported('too deep')
    return ''
  }
  const inner = (): string => kids(n).map((k) => render(k, c, depth + 1)).join('')
  const a = n.attrs ?? {}
  // A list inside a list sits next to its items in ADF; HTML wants it inside an item.
  const items = (): string =>
    kids(n)
      .map((k) => (k.type === n.type ? `<li data-nest>${render(k, c, depth + 1)}</li>` : render(k, c, depth + 1)))
      .join('')
  switch (n.type) {
    case 'doc':
      return inner()
    case 'paragraph': {
      const body = inner()
      return body ? `<p>${body}</p>` : ''
    }
    case 'heading': {
      const l = int(a.level, 1, 6) ?? 2
      return `<h${l}>${inner()}</h${l}>`
    }
    case 'text':
      return text(n, c)
    case 'hardBreak':
      return '<br>'
    case 'bulletList':
      return `<ul>${inner()}</ul>`
    case 'orderedList': {
      const start = int(a.order, 0, 1_000_000)
      return `<ol${start !== null && start !== 1 ? ` start="${start}"` : ''}>${inner()}</ol>`
    }
    case 'listItem':
      return `<li>${inner()}</li>`
    case 'taskList':
      return `<ul data-tasks>${items()}</ul>`
    case 'taskItem':
      return `<li data-task="${a.state === 'DONE' ? 'done' : 'todo'}">${inner()}</li>`
    case 'decisionList':
      return `<ul data-decisions>${items()}</ul>`
    case 'decisionItem':
      return `<li data-decision>${inner()}</li>`
    case 'codeBlock': {
      const lang = str(a.language)
      const code = kids(n)
        .map((k) => str(k.text))
        .join('')
      return `<pre${/^[\w+#.-]{1,30}$/.test(lang) ? ` data-language="${esc(lang)}"` : ''}><code>${esc(code)}</code></pre>`
    }
    case 'blockquote':
      return `<blockquote>${inner()}</blockquote>`
    case 'rule':
      return '<hr>'
    case 'panel': {
      const t = PANELS.includes(str(a.panelType)) ? str(a.panelType) : 'info'
      return `<div data-panel="${t}">${inner()}</div>`
    }
    case 'table':
      return `<table><tbody>${inner()}</tbody></table>`
    case 'tableRow':
      return `<tr>${inner()}</tr>`
    case 'tableHeader':
    case 'tableCell': {
      const tag = n.type === 'tableHeader' ? 'th' : 'td'
      const cs = int(a.colspan, 2, 100)
      const rs = int(a.rowspan, 2, 1000)
      return `<${tag}${cs ? ` colspan="${cs}"` : ''}${rs ? ` rowspan="${rs}"` : ''}>${inner()}</${tag}>`
    }
    case 'mention': {
      const t = str(a.text)
      return `<span data-mention>${esc(t ? (t.startsWith('@') ? t : `@${t}`) : '@someone')}</span>`
    }
    case 'emoji':
      return esc(emoji(a))
    case 'status': {
      const color = STATUS_COLORS.includes(str(a.color)) ? str(a.color) : 'neutral'
      return `<span data-status="${color}">${esc(str(a.text))}</span>`
    }
    case 'date': {
      const d = date(a.timestamp)
      return d ? `<time>${d}</time>` : ''
    }
    case 'inlineCard':
      return link(a.url ?? (a.data as Record<string, unknown> | undefined)?.url, c)
    case 'blockCard':
    case 'embedCard':
      return `<p>${link(a.url ?? (a.data as Record<string, unknown> | undefined)?.url, c)}</p>`
    case 'mediaSingle':
      return `<p data-media>${inner()}</p>`
    case 'mediaGroup':
      return `<p data-media>${kids(n)
        .map((k) => render(k, c, depth + 1))
        .join(' ')}</p>`
    case 'media':
    case 'mediaInline':
      return media(n, c)
    case 'caption':
      return `<br><span data-caption>${inner()}</span>`
    case 'expand':
    case 'nestedExpand':
      return `<details data-expand><summary>${esc(str(a.title) || 'Details')}</summary>${inner()}</details>`
    case 'layoutSection':
      return `<div data-layout>${inner()}</div>`
    case 'layoutColumn':
      return `<div>${inner()}</div>`
    case 'placeholder':
      return ''
    default:
      if (c.strict) throw new Unsupported(String(n.type))
      return typeof n.text === 'string' ? esc(n.text) : inner()
  }
}

/**
 * HTML for an ADF body, or null when the ADF holds nothing. Throws when `strict` and the ADF holds a node this
 * module does not know. `slots` are the attachments for its file media nodes, in order.
 */
export function adfToHtml(adf: unknown, o: { site: string; strict?: boolean; slots?: MediaSlot[] | null }): string | null {
  if (!isNode(adf) || adf.type !== 'doc') return null
  const html = render(adf, { site: o.site, strict: !!o.strict, slots: o.slots ?? null, next: 0 }, 0)
  return html.trim() ? html : null
}

/**
 * What the ticket view shows for a description or comment: wusel's HTML from the ADF, or Jira's rendered HTML
 * when the ADF is missing, holds a node this module does not know, or names files the rendered HTML does not.
 */
export function bodyHtml(adf: unknown, rendered: string | null | undefined, site: string): string | null {
  const fallback = rendered || null
  if (!isNode(adf) || adf.type !== 'doc') return fallback
  let slots: MediaSlot[] | null = null
  if (fallback) {
    slots = mediaSlots(fallback, site)
    if (slots.length !== fileMedia(adf)) return fallback
  }
  try {
    return adfToHtml(adf, { site, strict: !!fallback, slots }) ?? fallback
  } catch (e) {
    if (e instanceof Unsupported) return fallback
    throw e
  }
}
