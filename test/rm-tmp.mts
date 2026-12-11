import { rmSync } from 'node:fs'

/** Removes a test's temp folder. Windows will not remove a folder while a session's process still runs in it, and
 * a ConPTY process ends a moment after its kill: retry there, and leave the folder to the runner if it still fails. */
export const rmTmp = (dir: string): void => {
  if (process.platform !== 'win32') return rmSync(dir, { recursive: true, force: true })
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  } catch {}
}
