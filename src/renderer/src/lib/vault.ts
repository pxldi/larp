// The vault on the renderer's side: the folder main has (null: none set, so the panel does not exist), its file
// list, kept fresh by main's watcher, the pictures notes embed, and the app's theme for the drawing editor.
// One listener per main event, fanned out here, so every open vault view (a session's side panel, the Vault tab)
// shares them: main has one index and one set of watchers however many views are open. What each view keeps for
// itself is its open note, its open folders and its search.
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { VaultFile, VaultList } from '../../../../shared/vault.mts'

type Sub = () => void
const store = <T,>(initial: T) => {
  let value = initial
  const subs = new Set<Sub>()
  return {
    get: () => value,
    set: (v: T) => {
      value = v
      for (const f of subs) f()
    },
    subscribe: (f: Sub) => {
      subs.add(f)
      return () => void subs.delete(f)
    }
  }
}

/** undefined until main answered. */
const root = store<string | null | undefined>(undefined)
const list = store<{ list: VaultList | null; error: string | null }>({ list: null, error: null })
const changeSubs = new Set<(paths: string[]) => void>()

let started = false
function start(): void {
  if (started || !window.vault) return
  started = true
  void window.vault.root().then(root.set, () => root.set(null))
  window.vault.onRoot((r) => {
    list.set({ list: null, error: null })
    root.set(r)
    if (r && listWanted) void refresh()
  })
  window.vault.onChanged((paths) => {
    // A read that started before this change must not answer for after it.
    for (const p of paths) reading.delete(p)
    for (const f of changeSubs) f(paths)
    if (listWanted) scheduleRefresh()
  })
}

/** The vault folder; null when none is set (the panel is then nowhere), undefined before main answered. */
export function useVaultRoot(): string | null | undefined {
  start()
  return useSyncExternalStore(root.subscribe, root.get)
}

let listWanted = false
let seq = 0
let loading = false
let timer: ReturnType<typeof setTimeout> | null = null
async function refresh(): Promise<void> {
  const n = ++seq
  loading = true
  try {
    const l = await window.vault.list()
    if (n === seq) list.set({ list: l, error: null })
  } catch (e) {
    if (n === seq) list.set({ list: null, error: (e as Error).message })
  } finally {
    if (n === seq) loading = false
  }
}
/** Several files of one write burst (an agent saving five notes) refresh the list once. */
function scheduleRefresh(): void {
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    void refresh()
  }, 60)
}

/** The vault's files and folders. The first caller has main index the vault. */
export function useVaultList(): { list: VaultList | null; error: string | null; reload: () => void } {
  start()
  const v = useSyncExternalStore(list.subscribe, list.get)
  const r = useSyncExternalStore(root.subscribe, root.get)
  useEffect(() => {
    if (!r) return
    // A second view that mounts while the first one's list is still on its way waits for that one.
    if (!listWanted || (!list.get().list && !loading)) {
      listWanted = true
      void refresh()
    }
  }, [r])
  return { ...v, reload: () => void refresh() }
}

/** Run `cb` with the vault paths every change on disk touched. */
export function onVaultChange(cb: (paths: string[]) => void): () => void {
  start()
  changeSubs.add(cb)
  return () => void changeSubs.delete(cb)
}

/** Read a vault file. Views that ask for the same file at once (both showing the note a change touched) share one read. */
const reading = new Map<string, Promise<VaultFile>>()
export function readVault(path: string): Promise<VaultFile> {
  let p = reading.get(path)
  if (!p) {
    p = window.vault.read(path)
    reading.set(path, p)
    const done = (): void => void (reading.get(path) === p && reading.delete(path))
    p.then(done, done)
  }
  return p
}

// ---- Pictures notes embed: read once per version of the file.

const pictures = new Map<string, Promise<string | null>>()
export function vaultPicture(path: string, mtime: number): Promise<string | null> {
  const key = `${mtime}:${path}`
  let p = pictures.get(key)
  if (!p) {
    p = readVault(path).then(
      (f) => (f.kind === 'image' ? f.url : null),
      () => null
    )
    pictures.set(key, p)
    // A long session of notes does not keep every picture it ever showed.
    if (pictures.size > 80) pictures.delete(pictures.keys().next().value!)
  }
  return p
}

// ---- The app's theme, as the `dark` class on <html> says.

const isDark = (): boolean => document.documentElement.classList.contains('dark')
const theme = store(typeof document === 'undefined' ? false : isDark())
let watching = false
export function useDark(): boolean {
  if (!watching && typeof MutationObserver !== 'undefined') {
    watching = true
    new MutationObserver(() => theme.get() !== isDark() && theme.set(isDark())).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  }
  return useSyncExternalStore(theme.subscribe, theme.get)
}

// ---- Per view: the open folders of the tree. A view is a session's side panel (its session id) or the Vault tab
// (`@vault`), so the keys never meet.

const TREE = (view: string): string => `vault-tree:${view}`
export function useOpenFolders(view: string): [Set<string>, (next: Set<string>) => void] {
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(TREE(view)) ?? '[]') as string[])
    } catch {
      return new Set()
    }
  })
  const set = (next: Set<string>): void => {
    setOpen(next)
    try {
      localStorage.setItem(TREE(view), JSON.stringify([...next]))
    } catch {
      /* ignore */
    }
  }
  return [open, set]
}

// ---- Per view: the open note. A session's side panel keeps it in its SideState; the Vault tab keeps it here, in
// localStorage `vault-note:<view>`, so it survives a reload and a side panel can hand it a note.

/** The note a vault view shows, as a vault path; `heading` scrolls to it, `edit` opens it in the editor. */
export interface VaultNote {
  path: string
  heading?: string | null
  /** Changes on every open, so a second click on the same link scrolls again. */
  at: number
  edit?: boolean
}

const NOTE = (view: string): string => `vault-note:${view}`
const notes = new Map<string, ReturnType<typeof store<VaultNote | null>>>()

function parseNote(raw: string | null): VaultNote | null {
  try {
    const n = raw ? (JSON.parse(raw) as Partial<VaultNote>) : null
    return n && typeof n.path === 'string' && n.path ? { path: n.path, heading: n.heading ?? null, at: typeof n.at === 'number' ? n.at : 0, ...(n.edit ? { edit: true } : {}) } : null
  } catch {
    return null
  }
}

function noteStore(view: string): ReturnType<typeof store<VaultNote | null>> {
  let st = notes.get(view)
  if (!st) {
    let saved: string | null = null
    try {
      saved = localStorage.getItem(NOTE(view))
    } catch {
      /* storage off */
    }
    st = store<VaultNote | null>(parseNote(saved))
    notes.set(view, st)
  }
  return st
}

export function getVaultNote(view: string): VaultNote | null {
  return noteStore(view).get()
}

/** Show a note in a view, or its tree (null). A mounted view follows at once. */
export function setVaultNote(view: string, note: VaultNote | null): void {
  noteStore(view).set(note)
  try {
    if (note) localStorage.setItem(NOTE(view), JSON.stringify(note))
    else localStorage.removeItem(NOTE(view))
  } catch {
    /* storage off */
  }
}

export function useVaultNote(view: string): [VaultNote | null, (note: VaultNote | null) => void] {
  const st = noteStore(view)
  const note = useSyncExternalStore(st.subscribe, st.get)
  return [note, (n) => setVaultNote(view, n)]
}
