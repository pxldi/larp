// Where the daemon keeps its files: the session list, and per session its status, status line and hook output.
import { configDir, socketPath, stateDir } from '../shared/paths.mts'

export const STATE = stateDir()

export const SOCKET = socketPath()

/** The config folder (config.json, prompts/ with the user's own role prompts). */
export const CONFIG_DIR = configDir()
