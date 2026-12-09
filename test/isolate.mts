// Tests that load daemon modules import this first. daemon/state.mts reads these paths when it loads, and ES
// imports run in the order they are written, so the state, config and socket paths point into a temp folder
// before any daemon module sees them.
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const tmp = mkdtempSync(join(tmpdir(), 'wusel-test-'))
process.env.XDG_STATE_HOME = join(tmp, 'state')
process.env.XDG_CONFIG_HOME = join(tmp, 'config')
process.env.WUSEL_SOCKET = join(tmp, 'wusel.sock')
mkdirSync(join(tmp, 'state'), { recursive: true })
