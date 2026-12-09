// Ticket files over IPC: pictures as data: URIs for the ticket view and the image viewer, other files opened
// or saved on an explicit action. The renderer names tracker, ticket and attachment id, never a URL, so
// nothing here fetches an address the page chose with the tracker's token.
import { type BrowserWindow, dialog, ipcMain, nativeImage, shell } from 'electron'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Attachment } from '../../../shared/board'
import { isTicketKey } from '../../../shared/keys.mts'
import { safeFileName, VIEWABLE } from '../../../shared/media.mts'
import type { TrackerRegistry } from './registry.mts'

/** Grid thumbnails wider than this are scaled down; smaller pictures (pixel art) pass as they are. */
const THUMB_WIDTH = 480
/** Data URIs kept in memory, newest last; the oldest go first past this many bytes. */
const CACHE_BYTES = 96_000_000

const cache = new Map<string, string | null>()
let cached = 0
const remember = (k: string, v: string | null): string | null => {
  if (cache.has(k)) cached -= cache.get(k)?.length ?? 0
  cache.delete(k)
  cache.set(k, v)
  cached += v?.length ?? 0
  for (const [old, val] of cache) {
    if (cached <= CACHE_BYTES) break
    cache.delete(old)
    cached -= val?.length ?? 0
  }
  return v
}

/** A thumbnail for the grid; animated GIFs and formats nativeImage cannot read stay as they are. */
function thumb(data: Uint8Array, type: string): { data: Uint8Array; type: string } {
  if (type === 'image/gif') return { data, type }
  const img = nativeImage.createFromBuffer(Buffer.from(data))
  if (img.isEmpty() || img.getSize().width <= THUMB_WIDTH) return { data, type }
  const small = img.resize({ width: THUMB_WIDTH, quality: 'good' })
  return type === 'image/jpeg' ? { data: small.toJPEG(82), type } : { data: small.toPNG(), type: 'image/png' }
}

export function setupAttachments(r: TrackerRegistry, getWin: () => BrowserWindow | null): void {
  const check = (key: string, id: string): void => {
    if (!isTicketKey(key)) throw new Error('Invalid key')
    if (!/^[\w-]{1,64}$/.test(String(id))) throw new Error('Invalid attachment id')
  }
  const tracker = (id: string) => {
    const t = r.get(id)
    if (!t.attachments || !t.attachment) throw new Error(`${t.name} has no attachments`)
    return { list: t.attachments.bind(t), bytes: t.attachment.bind(t) }
  }
  /** The file with its name, for open and save. */
  const file = async (id: string, key: string, att: string): Promise<{ meta: Attachment | undefined; data: Uint8Array }> => {
    const t = tracker(id)
    const [list, got] = await Promise.all([t.list(key), t.bytes(key, att)])
    if (!got) throw new Error('The file could not be loaded')
    return { meta: list.find((a) => a.id === att), data: got.data }
  }

  ipcMain.handle('board:attachments', async (_e, id: string, key: string): Promise<Attachment[]> => {
    if (!isTicketKey(key)) throw new Error('Invalid key')
    return tracker(id).list(key)
  })
  ipcMain.handle('board:attachment-image', async (_e, id: string, key: string, att: string, small: boolean) => {
    check(key, att)
    const k = `${id}\n${key}\n${att}\n${small ? 't' : 'f'}`
    if (cache.has(k)) return remember(k, cache.get(k)!)
    const got = await tracker(id).bytes(key, String(att))
    if (!got || !VIEWABLE.test(got.type)) return remember(k, null)
    const img = small ? thumb(got.data, got.type) : got
    return remember(k, `data:${img.type};base64,${Buffer.from(img.data).toString('base64')}`)
  })
  // The only ways a ticket file reaches the system: the user clicked Open or Save on it.
  ipcMain.handle('board:open-attachment', async (_e, id: string, key: string, att: string) => {
    check(key, att)
    const { meta, data } = await file(id, key, String(att))
    const dir = await mkdtemp(join(tmpdir(), 'wusel-file-'))
    const path = join(dir, safeFileName(meta?.name ?? '', `attachment-${att}`))
    await writeFile(path, data, { mode: 0o600 })
    const err = await shell.openPath(path)
    if (err) throw new Error(err)
  })
  ipcMain.handle('board:save-attachment', async (_e, id: string, key: string, att: string) => {
    check(key, att)
    const name = safeFileName((await tracker(id).list(key)).find((a) => a.id === att)?.name ?? '', `attachment-${att}`)
    const w = getWin()
    const opts = { defaultPath: join(homedir(), 'Downloads', name) }
    const res = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return
    const got = await tracker(id).bytes(key, String(att))
    if (!got) throw new Error('The file could not be loaded')
    await writeFile(res.filePath, got.data)
  })
}
