import { rmSync } from 'node:fs'

/**
 * Removes a test's temp folder; the after hook returns its promise. On Windows a killed ConPTY session ends a moment
 * later: test files that exited at once crashed now and then, so the hook waits a second there. Windows will not
 * remove a folder a process still runs in, and retrying made test files hang on CI, so it tries once and leaves the
 * rest to the runner.
 */
export async function rmTmp(dir: string): Promise<void> {
  if (process.platform === 'win32') await new Promise((r) => setTimeout(r, 1000))
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch (e) {
    if (process.platform !== 'win32') throw e
  }
}
