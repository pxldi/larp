// Renames a finished temp file over the real one. On Windows the rename fails with EPERM, EACCES or EBUSY while
// another process (a reader, the virus scanner, the search indexer) has the target open, so it is tried again for a
// moment there. Elsewhere it is a plain rename.
import { rename } from 'node:fs/promises'

const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY'])

export async function replaceFile(from: string, to: string, tries = 20): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      return await rename(from, to)
    } catch (e) {
      if (process.platform !== 'win32' || i >= tries || !BUSY.has((e as NodeJS.ErrnoException).code ?? '')) throw e
      await new Promise((r) => setTimeout(r, 10 + i * 10))
    }
  }
}
