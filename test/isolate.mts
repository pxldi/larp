// Tests that load daemon modules import this first. daemon/state.mts reads these paths when it loads, and ES
// imports run in the order they are written, so the state, config and socket paths point into a temp folder
// before any daemon module sees them. Data, cache and runtime go there too: a daemon start runs the move from
// the old folders (shared/migrate.mts), which must never see the real ones.
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const tmp = mkdtempSync(join(tmpdir(), 'larp-test-'))
process.env.XDG_STATE_HOME = join(tmp, 'state')
process.env.XDG_CONFIG_HOME = join(tmp, 'config')
process.env.XDG_DATA_HOME = join(tmp, 'data')
process.env.XDG_CACHE_HOME = join(tmp, 'cache')
process.env.XDG_RUNTIME_DIR = join(tmp, 'run')
process.env.LARP_SOCKET = join(tmp, 'larp.sock')
mkdirSync(join(tmp, 'state'), { recursive: true })
mkdirSync(join(tmp, 'run'), { recursive: true, mode: 0o700 })
