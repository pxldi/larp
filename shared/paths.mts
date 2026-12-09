// Where the app and the daemon keep their files, after the XDG base directories:
// config (config.json, trackers.json, secrets, and Electron's own data: Local Storage, Partitions …),
// state (sessions, status files, app.json), data (board caches), cache (usage) and the daemon's socket.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { APP_ID } from './brand.mts'
import { appEnv } from './env.mts'

type Env = NodeJS.ProcessEnv

export interface BaseDirs {
  config: string
  state: string
  data: string
  cache: string
  runtime: string
}

/** The XDG base directories, with their defaults. */
export const baseDirs = (env: Env = process.env, home = homedir()): BaseDirs => ({
  config: env.XDG_CONFIG_HOME ?? join(home, '.config'),
  state: env.XDG_STATE_HOME ?? join(home, '.local/state'),
  data: env.XDG_DATA_HOME ?? join(home, '.local/share'),
  cache: env.XDG_CACHE_HOME ?? join(home, '.cache'),
  runtime: env.XDG_RUNTIME_DIR ?? join(home, '.local/state')
})

export const configDir = (env: Env = process.env, home = homedir()): string => join(baseDirs(env, home).config, APP_ID)
export const stateDir = (env: Env = process.env, home = homedir()): string => join(baseDirs(env, home).state, APP_ID)
export const dataDir = (env: Env = process.env, home = homedir()): string => join(baseDirs(env, home).data, APP_ID)
export const cacheDir = (env: Env = process.env, home = homedir()): string => join(baseDirs(env, home).cache, APP_ID)

/** The daemon's unix socket: LARP_SOCKET, else <runtime dir>/larp.sock. */
export const socketPath = (env: Env = process.env, home = homedir()): string =>
  appEnv('SOCKET', env) ?? join(baseDirs(env, home).runtime, `${APP_ID}.sock`)
