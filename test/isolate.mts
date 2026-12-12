// Tests that load daemon modules import this first. daemon/state.mts reads these paths when it loads, and ES
// imports run in the order they are written, so the state, config and socket paths point into a temp folder
// before any daemon module sees them. Data, cache and runtime go there too: a daemon start runs the move from
// the old folders (shared/migrate.mts), which must never see the real ones.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

// realpath: Windows runners hand out the temp folder as an 8.3 short name (RUNNER~1), git prints the long one.
export const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'larp-test-')))
process.env.XDG_STATE_HOME = join(tmp, 'state')
process.env.XDG_CONFIG_HOME = join(tmp, 'config')
process.env.XDG_DATA_HOME = join(tmp, 'data')
process.env.XDG_CACHE_HOME = join(tmp, 'cache')
process.env.XDG_RUNTIME_DIR = join(tmp, 'run')
// Windows: a named pipe, unique to this test file, since a pipe cannot live in a folder.
process.env.LARP_SOCKET = process.platform === 'win32' ? `\\\\.\\pipe\\${basename(tmp)}` : join(tmp, 'larp.sock')
mkdirSync(join(tmp, 'state'), { recursive: true })
mkdirSync(join(tmp, 'run'), { recursive: true, mode: 0o700 })
