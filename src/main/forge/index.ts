// The Forge panel's IPC (`forge:*`). The GitLab token is encrypted with safeStorage and leaves main only as a
// header to the configured GitLab; the renderer learns whether there is one, never what it is.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ipcMain, net, safeStorage } from 'electron'
import type { Session } from '../../../shared/protocol'
import { ForgeService, runGh } from './service.mts'
import { type Crypt, ForgeTokens } from './tokens.mts'

/** safeStorage when a keyring backs it; on Linux "basic_text" encrypts with a fixed key, which protects nothing. */
function crypt(): Crypt | null {
  if (!safeStorage.isEncryptionAvailable()) return null
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return null
  return { encrypt: (p) => safeStorage.encryptString(p), decrypt: (c) => safeStorage.decryptString(c) }
}

export function setupForge(known: Map<string, Session>): ForgeService {
  const dir = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'wusel')
  const forge = new ForgeService({
    session: (id) => {
      const s = known.get(String(id))
      return s ? { dir: s.worktree?.path ?? s.dir } : null
    },
    gh: runGh(),
    // Chromium's network stack: the system's certificates and proxy, which a company GitLab often needs.
    fetch: (url, init) => net.fetch(url, init),
    tokens: new ForgeTokens(dir, crypt)
  })
  ipcMain.handle('forge:view', (_e, session: string, fresh: unknown) => forge.view(String(session), fresh === true))
  ipcMain.handle('forge:jobs', (_e, session: string, pipeline: unknown) => forge.jobs(String(session), pipeline))
  ipcMain.handle('forge:log', (_e, session: string, job: unknown) => forge.log(String(session), job))
  ipcMain.handle('forge:act', (_e, session: string, what: unknown, target: unknown, id: unknown) => forge.act(String(session), what, target, id))
  ipcMain.handle('forge:dots', (_e, sessions: unknown) => forge.dots(sessions))
  ipcMain.handle('forge:inbox', () => forge.inbox())
  ipcMain.handle('forge:gitlab', () => forge.gitlabInfo())
  ipcMain.handle('forge:set-gitlab', (_e, url: unknown, token: unknown) => forge.setGitlab(url, token))
  ipcMain.handle('forge:remove-gitlab', () => forge.removeGitlab())
  ipcMain.handle('forge:test-gitlab', (_e, url: unknown, token: unknown) => forge.testGitlab(url, token))
  return forge
}
