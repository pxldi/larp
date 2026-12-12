import { rmSync } from 'node:fs'

/**
 * Removes a test's temp folder. Windows will not remove a folder that a session's process still runs in, so there it
 * tries once and leaves the rest to the runner.
 */
export async function rmTmp(dir: string): Promise<void> {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch (e) {
    if (process.platform !== 'win32') throw e
  }
}
