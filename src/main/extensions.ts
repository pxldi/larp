// Optional extensions beside the boards. Each has a folder in src/extensions/ and one line in EXTENSIONS below
// (and one in src/renderer/src/extensions.tsx). An extension runs only when trackers.json has a section for
// it, or in demo mode; otherwise it gets no IPC, no polling and no panel.
import { type BrowserWindow, ipcMain, Notification } from 'electron'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EXT_NAME } from '../../shared/extensions.mts'

export interface ExtensionContext {
  /** The extension's section of trackers.json ("extensions": { "<id>": … }); undefined in demo mode. */
  config: unknown
  /** WUSEL_DEMO: made-up data, nothing leaves the machine. */
  demo: boolean
  /** WUSEL_JIRA_READONLY: writes to outside services must be refused. */
  readonly: boolean
  /** Answer the panel's `invoke(id, channel, …)`. */
  handle(channel: string, fn: (...args: unknown[]) => unknown): void
  /** Push to the panel's `on(id, channel, …)`. */
  send(channel: string, ...args: unknown[]): void
  /** A desktop notification; a click brings the window up. */
  notify(title: string, body: string): void
  /** The window is in front. */
  focused(): boolean
  loadState<T>(): Promise<T | null>
  saveState(state: unknown): Promise<void>
}

export interface MainExtension {
  id: string
  /** Called once at start; returns how to stop. */
  start(ctx: ExtensionContext): () => void
}

const EXTENSIONS: MainExtension[] = []

interface Host {
  getWin: () => BrowserWindow | null
  sections: Record<string, unknown>
  demo: boolean
  readonly: boolean
  stateDir: string
  notify: (title: string, body: string) => void
}

const stops: (() => void)[] = []

export function startExtensions(h: Host): void {
  const on = EXTENSIONS.filter((e) => EXT_NAME.test(e.id) && (h.demo || h.sections[e.id] !== undefined))
  ipcMain.handle('ext:list', () => on.map((e) => e.id))
  for (const e of on) {
    const file = join(h.stateDir, `${e.id}.json`)
    const ctx: ExtensionContext = {
      config: h.demo ? undefined : h.sections[e.id],
      demo: h.demo,
      readonly: h.readonly,
      handle: (channel, fn) => {
        if (!EXT_NAME.test(channel)) throw new Error(`Bad channel ${channel}`)
        ipcMain.handle(`ext:${e.id}:${channel}`, (_e, ...args: unknown[]) => fn(...args))
      },
      send: (channel, ...args) => {
        const w = h.getWin()
        if (w && !w.isDestroyed()) w.webContents.send(`ext:${e.id}:${channel}`, ...args)
      },
      notify: (title, body) => {
        if (Notification.isSupported()) h.notify(title, body)
      },
      focused: () => !!h.getWin()?.isFocused(),
      loadState: async <T>() => {
        try {
          return JSON.parse(await readFile(file, 'utf8')) as T
        } catch {
          return null
        }
      },
      saveState: async (state) => {
        await mkdir(h.stateDir, { recursive: true })
        await writeFile(file, JSON.stringify(state))
      }
    }
    try {
      stops.push(e.start(ctx))
    } catch (err) {
      console.error(`extension ${e.id} failed to start:`, err)
    }
  }
}

export function stopExtensions(): void {
  for (const stop of stops.splice(0)) stop()
}
