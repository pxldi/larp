// Where the app and the daemon keep their files, after the XDG base directories:
// config (config.json, trackers.json, secrets, and Electron's own data: Local Storage, Partitions …),
// state (sessions, status files, app.json), data (board caches), cache (usage) and the daemon's socket.
import { homedir } from 'node:os'
import { join, resolve, win32 } from 'node:path'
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

/**
 * The XDG base directories, with their defaults. On Windows the defaults are %APPDATA% for config and
 * %LOCALAPPDATA% for the rest; the XDG variables still win there, so tests can point every folder into a temp dir.
 */
export const baseDirs = (env: Env = process.env, home = homedir(), platform = process.platform): BaseDirs => {
  if (platform !== 'win32')
    return {
      config: env.XDG_CONFIG_HOME ?? join(home, '.config'),
      state: env.XDG_STATE_HOME ?? join(home, '.local/state'),
      data: env.XDG_DATA_HOME ?? join(home, '.local/share'),
      cache: env.XDG_CACHE_HOME ?? join(home, '.cache'),
      runtime: env.XDG_RUNTIME_DIR ?? join(home, '.local/state')
    }
  const local = env.LOCALAPPDATA ?? win32.join(home, 'AppData', 'Local')
  return {
    config: env.XDG_CONFIG_HOME ?? env.APPDATA ?? win32.join(home, 'AppData', 'Roaming'),
    state: env.XDG_STATE_HOME ?? local,
    data: env.XDG_DATA_HOME ?? local,
    cache: env.XDG_CACHE_HOME ?? local,
    runtime: env.XDG_RUNTIME_DIR ?? local
  }
}

/** On Windows state and cache share %LOCALAPPDATA% with data, so each gets its own folder inside LARP's. */
const appDir = (kind: 'state' | 'cache', xdg: string | undefined, env: Env, home: string, platform: NodeJS.Platform): string =>
  platform === 'win32' && xdg === undefined ? win32.join(baseDirs(env, home, platform)[kind], APP_ID, kind) : join(baseDirs(env, home, platform)[kind], APP_ID)

export const configDir = (env: Env = process.env, home = homedir(), platform = process.platform): string => join(baseDirs(env, home, platform).config, APP_ID)
export const stateDir = (env: Env = process.env, home = homedir(), platform = process.platform): string =>
  appDir('state', env.XDG_STATE_HOME, env, home, platform)
export const dataDir = (env: Env = process.env, home = homedir(), platform = process.platform): string => join(baseDirs(env, home, platform).data, APP_ID)
export const cacheDir = (env: Env = process.env, home = homedir(), platform = process.platform): string =>
  appDir('cache', env.XDG_CACHE_HOME, env, home, platform)

/** A Windows named pipe: Node listens on and connects to these by path, as to a unix socket. */
export const isPipe = (p: string): boolean => /^[\\/]{2}[.?][\\/]pipe[\\/]/i.test(p)

/**
 * The daemon's socket: LARP_SOCKET, else <runtime dir>/larp.sock. Windows has no unix sockets in Node, so there it is
 * a named pipe per user (pipe names are machine-wide).
 */
export const socketPath = (env: Env = process.env, home = homedir(), platform = process.platform): string =>
  appEnv('SOCKET', env) ??
  (platform === 'win32' ? `\\\\.\\pipe\\${APP_ID}-${(env.USERNAME ?? 'user').replace(/[\\/]/g, '_')}` : join(baseDirs(env, home, platform).runtime, `${APP_ID}.sock`))

/** Where Claude Code's installer puts the CLI: ~/.local/bin/claude, claude.exe on Windows. */
export const defaultClaude = (home = homedir(), platform = process.platform): string =>
  join(home, '.local', 'bin', platform === 'win32' ? 'claude.exe' : 'claude')

/** A path git printed, in Node's form: Git for Windows prints C:/x/y where Node builds C:\\x\\y. */
export const gitPath = (p: string): string => (p ? resolve(p) : p)

/** `~` and `~/…` with the home folder put in; on Windows `~\…` too, with backslashes throughout. Other paths come back as they are. */
export const expandHome = (p: string, home = homedir(), platform = process.platform): string =>
  platform === 'win32' ? (/^~(?=[\\/]|$)/.test(p) ? win32.join(home, p.slice(1)) : p) : p.replace(/^~(?=\/|$)/, () => home)
