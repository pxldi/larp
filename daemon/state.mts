// Where the daemon keeps its files: the session list, and per session its status, status line and hook output.
import { homedir } from 'node:os'
import { join } from 'node:path'

export const STATE = join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local/state'), 'wusel')

export const SOCKET =
  process.env.WUSEL_SOCKET ?? join(process.env.XDG_RUNTIME_DIR ?? join(homedir(), '.local/state'), 'wusel.sock')

/** wusel's config folder (config.json, prompts/ with the user's own role prompts). */
export const CONFIG_DIR = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'wusel')
