import { rmSync } from 'node:fs'

/** Removes a test's temp folder. Windows will not remove a folder while a session's process still runs in it, and
 * a ConPTY process ends a moment after its kill: try again for two seconds there, then leave it to the runner.
 * rmSync's own maxRetries retries every subfolder again at each level; with it, three test files never ended on CI. */
export function rmTmp(dir: string): void {
  if (process.platform !== 'win32') return rmSync(dir, { recursive: true, force: true })
  for (let i = 0; i < 20; i++) {
    try {
      return rmSync(dir, { recursive: true, force: true })
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
}
