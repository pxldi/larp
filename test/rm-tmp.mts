import { rmSync } from 'node:fs'

/** Removes a test's temp folder. Windows will not remove a folder while a session's process still runs in it, and
 * a ConPTY process ends a moment after its kill. Retrying there made three daemon test files hang on CI and three
 * crash, so Windows tries once and leaves the rest in the temp folder (on CI, the runner deletes it). */
export function rmTmp(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch (e) {
    if (process.platform !== 'win32') throw e
  }
}
