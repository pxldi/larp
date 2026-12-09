// A ticket's pictures and files: the grid under the description, the pictures inside ticket HTML, and the
// image viewer over all of them. Bytes come from main through the tracker's auth; nothing opens in the browser.
import { Hint } from '@/components/ui/tooltip'
import { Download, FileText, ExternalLink, Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { useEffect, useState } from 'react'
import type { Attachment } from '../../../../shared/board'
import { attachmentIdIn, fileSize, ticketImages } from '../../../../shared/media.mts'
import { openImage, type ViewerImage } from '@/components/ImageViewer'
import { cleanErr } from './store'

// Thumbnails as data URIs by tracker, ticket and attachment. Full sizes are not kept here: the viewer holds the
// ones it shows and main keeps a bounded cache. A failed load is forgotten, so the next view tries again.
const pending = new Map<string, Promise<string | null>>()
const ready = new Map<string, string | null>()
const pictureKey = (tracker: string, key: string, id: string, thumb: boolean): string => `${tracker}\n${key}\n${id}\n${thumb ? 't' : 'f'}`

export function picture(tracker: string, key: string, id: string, thumb: boolean): Promise<string | null> {
  const load = (): Promise<string | null> => window.board.attachmentImage(tracker, key, id, thumb).catch(() => null)
  if (!thumb) return load()
  const k = pictureKey(tracker, key, id, thumb)
  let p = pending.get(k)
  if (!p) {
    p = load().then((s) => {
      if (s) ready.set(k, s)
      else pending.delete(k)
      return s
    })
    pending.set(k, p)
  }
  return p
}
const pictureNow = (tracker: string, key: string, id: string, thumb: boolean): string | null | undefined =>
  ready.get(pictureKey(tracker, key, id, thumb))

const lists = new Map<string, Attachment[]>()

/** The ticket's files, or null while they load (always [] for trackers without attachments). */
export function useAttachments(tracker: string, key: string, enabled: boolean, version: string): Attachment[] | null {
  const k = `${tracker}\n${key}`
  const [list, setList] = useState<Attachment[] | null>(enabled ? (lists.get(k) ?? null) : [])
  useEffect(() => {
    if (!enabled) return setList([])
    let alive = true
    setList(lists.get(k) ?? null)
    window.board.attachments(tracker, key).then(
      (l) => {
        lists.set(k, l)
        if (alive) setList(l)
      },
      () => alive && setList(lists.get(k) ?? [])
    )
    return () => {
      alive = false
    }
  }, [k, enabled, version])
  return list
}

/** Attachment ids of the pictures in sanitized ticket HTML, in order. */
export const inlineIds = (html: string | null): string[] => [...(html ?? '').matchAll(/data-att="([\w-]+)"/g)].map((m) => m[1])

/** Opens the viewer on the ticket's pictures, at attachment `start` (or at the cover's preview without a list). */
export function openTicketPictures(o: {
  tracker: string
  issueKey: string
  attachments: Attachment[] | null
  inline: string[]
  start: string | null
  /** The board's small cover, shown while the full one loads or when the tracker has no attachments. */
  coverSrc?: string | null
}): void {
  const { tracker, issueKey } = o
  const images = ticketImages(o.attachments ?? [], o.inline)
  const toItem = (a: Attachment): ViewerImage => ({
    src: pictureNow(tracker, issueKey, a.id, true) ?? (a.cover ? o.coverSrc : null) ?? null,
    load: () => picture(tracker, issueKey, a.id, false),
    name: a.name,
    detail: fileSize(a.size),
    width: a.width,
    height: a.height
  })
  const start = o.start ?? images.find((a) => a.cover)?.id ?? null
  const at = images.findIndex((a) => a.id === start)
  if (at >= 0) return openImage(images.map(toItem), at)
  // Not in the list (still loading, or a picture of another ticket): show it alone.
  if (start)
    return openImage([{ src: pictureNow(tracker, issueKey, start, true) ?? o.coverSrc ?? null, load: () => picture(tracker, issueKey, start, false) }], 0)
  if (o.coverSrc) openImage([{ src: o.coverSrc, name: 'Cover' }], 0)
}

/** Fills the `<img data-att>` placeholders that sanitize() leaves in ticket HTML. Runs again when the HTML changes. */
export function usePictures(root: React.RefObject<HTMLElement | null>, tracker: string, issueKey: string, html: string | null | undefined): void {
  useEffect(() => {
    const el = root.current
    if (!el || !html) return
    let alive = true
    el.querySelectorAll<HTMLImageElement>('img[data-att]').forEach((img) => {
      const id = img.dataset.att!
      if (img.getAttribute('src')) return
      void picture(tracker, issueKey, id, true).then((s) => {
        if (!alive) return
        if (!s) return img.classList.add('tk-img-broken')
        // Small pictures grow to the minimum height; pixel art must not blur on the way.
        img.onload = () => (img.style.imageRendering = img.naturalHeight < img.clientHeight ? 'pixelated' : 'auto')
        img.src = s
      })
    })
    return () => {
      alive = false
    }
  }, [root, tracker, issueKey, html])
}

/**
 * Clicks in ticket HTML: a picture opens the viewer, a link to a picture attachment too, a link to another file
 * opens it with the system's handler. Returns whether it handled the click.
 */
export function attachmentClick(
  e: React.MouseEvent,
  o: { tracker: string; issueKey: string; site: string; attachments: Attachment[] | null; inline: string[] }
): boolean {
  const t = e.target as Element
  const img = t.closest<HTMLImageElement>('img[data-att]')
  const href = img ? null : t.closest('a')?.getAttribute('href')
  const id = img?.dataset.att ?? attachmentIdIn(href, o.site)
  if (!id) return false
  e.preventDefault()
  const meta = o.attachments?.find((a) => a.id === id)
  const isPicture = img || meta?.image || (!meta && /\.(png|jpe?g|gif|webp)(\?|$)/i.test(href ?? ''))
  if (isPicture) openTicketPictures({ ...o, start: id })
  else void openFile(o.tracker, o.issueKey, id)
  return true
}

async function openFile(tracker: string, key: string, id: string): Promise<void> {
  try {
    await window.board.openAttachment(tracker, key, id)
  } catch (e) {
    toast.error('File not opened', { description: cleanErr(e as Error) })
  }
}
async function saveFile(tracker: string, key: string, id: string): Promise<void> {
  try {
    await window.board.saveAttachment(tracker, key, id)
  } catch (e) {
    toast.error('File not saved', { description: cleanErr(e as Error) })
  }
}

/** The ticket's attachments: pictures as a grid of thumbnails, other files as compact rows. */
export function Attachments({
  tracker,
  issueKey,
  attachments,
  inline,
  coverSrc
}: {
  tracker: string
  issueKey: string
  attachments: Attachment[] | null
  inline: string[]
  coverSrc?: string | null
}) {
  if (!attachments?.length) return null
  const images = attachments.filter((a) => a.image)
  const files = attachments.filter((a) => !a.image)
  return (
    <section className="mt-9 max-w-[72ch]" aria-label="Attachments">
      <div className="mb-3 flex items-center gap-2.5">
        <Paperclip size={14} className="text-fg-3" />
        <h3 className="text-[13px] font-semibold text-fg">Attachments</h3>
        <span className="text-[12px] font-medium tabular-nums text-fg-3">{attachments.length}</span>
      </div>
      {images.length > 0 && (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2">
          {images.map((a) => (
            <li key={a.id}>
              <button
                onClick={() => openTicketPictures({ tracker, issueKey, attachments, inline, start: a.id, coverSrc })}
                className="group/att block w-full overflow-hidden rounded-xl border border-line text-left transition-colors hover:border-line-strong focus-visible:border-[var(--ring)] focus-visible:outline-none"
              >
                <Tile tracker={tracker} issueKey={issueKey} a={a} />
                <span className="block border-t border-line px-2.5 py-1.5">
                  <span className="block truncate text-[12px] font-medium text-fg">{a.name}</span>
                  <span className="block truncate text-[11px] tabular-nums text-fg-3">
                    {fileSize(a.size)}
                    {a.width && a.height ? ` · ${a.width} × ${a.height}` : ''}
                    {a.cover ? ' · Cover' : ''}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className={['overflow-hidden rounded-xl border border-line', images.length ? 'mt-2' : ''].join(' ')}>
          {files.map((a) => (
            <li key={a.id} className="flex min-h-10 items-center gap-2.5 border-b border-line px-2.5 py-1.5 last:border-b-0">
              <FileText size={15} className="shrink-0 text-fg-3" />
              <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{a.name}</span>
              <span className="shrink-0 text-[11.5px] tabular-nums text-fg-3">{fileSize(a.size)}</span>
              <Hint label="Open with the system's app">
              <button
                onClick={() => void openFile(tracker, issueKey, a.id)}
                className="flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                <ExternalLink size={13} /> Open
              </button>
              </Hint>
              <Hint label="Save …">
              <button
                onClick={() => void saveFile(tracker, issueKey, a.id)}
                aria-label={`Save ${a.name}`}
                className="grid size-7 shrink-0 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                <Download size={14} />
              </button>
              </Hint>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Tile({ tracker, issueKey, a }: { tracker: string; issueKey: string; a: Attachment }) {
  const [src, setSrc] = useState<string | null | undefined>(() => pictureNow(tracker, issueKey, a.id, true))
  const [upscaled, setUpscaled] = useState(false)
  useEffect(() => {
    let alive = true
    void picture(tracker, issueKey, a.id, true).then((s) => alive && setSrc(s))
    return () => {
      alive = false
    }
  }, [tracker, issueKey, a.id])
  return (
    <span className="grid aspect-[4/3] place-items-center overflow-hidden bg-surface-2">
      {src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          onLoad={(e) => setUpscaled(e.currentTarget.naturalWidth < e.currentTarget.clientWidth)}
          className="size-full object-contain transition-transform duration-200 group-hover/att:scale-[1.03]"
          // Small pixel art grows to fill the tile; smoothing would blur it.
          style={{ imageRendering: upscaled ? 'pixelated' : 'auto' }}
        />
      ) : src === null ? (
        <span className="text-[11px] text-fg-3">Not loaded</span>
      ) : (
        <span className="skeleton size-full" />
      )}
    </span>
  )
}
