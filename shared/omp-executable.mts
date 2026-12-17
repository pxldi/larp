import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, extname, isAbsolute, join, resolve } from 'node:path'
import { expandHome } from './paths.mts'

/** Find the program without launching it or reading its credentials. */
export function ompExecutable(command = 'omp', options: { home?: string; path?: string } = {}): string | null {
  const file = expandHome(command, options.home)
  const candidates = /[\\/]/.test(file) || isAbsolute(file)
    ? [resolve(file)]
    : (options.path ?? process.env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, file))
  const extensions = process.platform === 'win32' && !extname(file) ? (process.env.PATHEXT ?? '.EXE;.COM').split(';') : ['']
  for (const candidate of candidates) for (const suffix of extensions) {
    try {
      const path = resolve(candidate + suffix)
      accessSync(path, constants.X_OK)
      if (statSync(path).isFile()) return path
    } catch { /* try the next PATH entry */ }
  }
  return null
}
