import { Play } from 'lucide-react'
import type { Result } from '../../../../shared/session-tools.mts'
import { openImage } from './ImageViewer'

type Shown = Result & { gone?: boolean }

const fileUrl = (p: string): string => `adfile://${encodeURI(p).replaceAll('#', '%23').replaceAll('?', '%3F')}`

export function openResultMedia(all: Shown[], selected: Result) {
  const files = all.filter((r) => !r.gone && r.kind === 'file' && r.path && (r.media === 'image' || r.media === 'video'))
  const index = files.findIndex((r) => r.id === selected.id)
  if (index < 0) return
  openImage(files.map((r) => ({ src: fileUrl(r.path!), name: r.title, video: r.media === 'video' })), index)
}

export function ResultMedia({ result, onOpen, compact }: { result: Result; onOpen: () => void; compact?: boolean }) {
  const src = fileUrl(result.path!)
  const clip = result.media === 'video'
  const size = compact ? 'h-full w-auto max-w-[96px] object-cover' : 'block max-h-[140px] max-w-[min(280px,100%)] object-contain'
  return (
    <button
      type="button"
      title={result.title}
      aria-label={`${clip ? 'Play' : 'Open'} ${result.title}`}
      onClick={(event) => { event.stopPropagation(); onOpen() }}
      className={`relative cursor-pointer overflow-hidden rounded-md border border-line bg-surface-2 hover:border-line-strong ${compact ? 'h-12' : 'mt-1.5 ml-[21px] block max-w-[calc(100%-21px)]'}`}
    >
      {clip ? (
        <>
          <video src={src} muted preload="metadata" aria-hidden className={`pointer-events-none ${size}`} />
          <span className="pointer-events-none absolute inset-0 grid place-items-center">
            <span className="grid size-7 place-items-center rounded-full bg-black/60 text-white">
              <Play size={13} fill="currentColor" />
            </span>
          </span>
        </>
      ) : <img src={src} alt={result.title} className={size} />}
    </button>
  )
}
