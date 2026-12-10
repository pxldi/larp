// The vault on the renderer's side: the folder main has (null: none set, so the panel does not exist), its file
// list, kept fresh by main's watcher, the pictures notes embed, and the app's theme for the drawing editor.
// One listener per main event, fanned out here, so every open vault tab shares them.
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { VaultList } from '../../../../shared/vault.mts'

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
let timer: ReturnType<typeof setTimeout> | null = null
async function refresh(): Promise<void> {
  const n = ++seq
  try {
    const l = await window.vault.list()
    if (n === seq) list.set({ list: l, error: null })
  } catch (e) {
    if (n === seq) list.set({ list: null, error: (e as Error).message })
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
    if (!listWanted || !list.get().list) {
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

// ---- Pictures notes embed: read once per version of the file.

const pictures = new Map<string, Promise<string | null>>()
export function vaultPicture(path: string, mtime: number): Promise<string | null> {
  const key = `${mtime}:${path}`
  let p = pictures.get(key)
  if (!p) {
    p = window.vault.read(path).then(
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

// ---- Per session: the open folders of the tree.

const TREE = (id: string): string => `vault-tree:${id}`
export function useOpenFolders(session: string): [Set<string>, (next: Set<string>) => void] {
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(TREE(session)) ?? '[]') as string[])
    } catch {
      return new Set()
    }
  })
  const set = (next: Set<string>): void => {
    setOpen(next)
    try {
      localStorage.setItem(TREE(session), JSON.stringify([...next]))
    } catch {
      /* ignore */
    }
  }
  return [open, set]
}
