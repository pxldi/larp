import { rmSync } from 'node:fs'

/**
 * Removes a test's temp folder once `stops` (Sessions.stopAll) are done; the after hook returns its promise, so the
 * file does not exit while ConPTY sessions wind down. Windows will not remove a folder a process still runs in: it
 * tries once and leaves the rest to the runner.
 */
export async function rmTmp(dir: string, stops: Promise<void>[] = []): Promise<void> {
  await Promise.all(stops)
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch (e) {
    if (process.platform !== 'win32') throw e
  }
}
