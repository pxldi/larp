// A drawing in the vault panel: the Excalidraw editor on a `.excalidraw` file (plain JSON), or a `.excalidraw.md`
// file of the Obsidian Excalidraw plugin in view mode (see shared/excalidraw-md.mts for why it stays read only).
// Loaded with React.lazy from Vault.tsx: Excalidraw and its CSS are a chunk of their own.
import { CaptureUpdateAction, Excalidraw, getSceneVersion, serializeAsJSON } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'
import { useEffect, useMemo, useRef } from 'react'
import { parsePluginDrawing } from '../../../../../shared/excalidraw-md.mts'

type Scene = { elements: unknown[]; appState: Record<string, unknown>; files: Record<string, unknown>; embedded: Record<string, string> }
type Api = {
  updateScene: (s: { elements: unknown[]; captureUpdate: unknown }) => void
  addFiles: (files: unknown[]) => void
  scrollToContent: (target?: undefined, opts?: { fitToContent?: boolean; viewportZoomFactor?: number; animate?: boolean }) => void
}

function parse(text: string, plugin: boolean): Scene {
  if (plugin) {
    const d = parsePluginDrawing(text)
    if (!d) return { elements: [], appState: {}, files: {}, embedded: {} }
    return { elements: d.scene.elements ?? [], appState: d.scene.appState ?? {}, files: d.scene.files ?? {}, embedded: d.embedded }
  }
  try {
    const j = JSON.parse(text) as { elements?: unknown[]; appState?: Record<string, unknown>; files?: Record<string, unknown> }
    return { elements: Array.isArray(j.elements) ? j.elements : [], appState: j.appState ?? {}, files: j.files ?? {}, embedded: {} }
  } catch {
    return { elements: [], appState: {}, files: {}, embedded: {} }
  }
}

const versionOf = (els: unknown[]): number => getSceneVersion(els as never)

export default function VaultDrawing({
  text,
  plugin,
  dark,
  onChange,
  picture
}: {
  /** The file's text as last read or saved. A new text from disk replaces the scene. */
  text: string
  /** A `.excalidraw.md` file: view mode, never saved. */
  plugin: boolean
  dark: boolean
  /** The scene as a `.excalidraw` file, after a change of the drawing (not of the view). */
  onChange: (json: string) => void
  /** A vault picture by link target, for the plugin's embedded files. */
  picture: (target: string) => Promise<{ dataURL: string; mimeType: string } | null>
}) {
  const api = useRef<Api | null>(null)
  const first = useMemo(() => parse(text, plugin), []) // eslint-disable-line react-hooks/exhaustive-deps
  /** The text this view shows and the scene version it had; onChange compares against them. Null until the first onChange. */
  const seen = useRef<{ text: string; version: number | null; files: number }>({ text, version: null, files: Object.keys(first.files).length })

  // A change on disk (an agent redrew it) while nothing here is unsaved: Vault.tsx hands the new text down.
  useEffect(() => {
    if (text === seen.current.text || !api.current) return
    const d = parse(text, plugin)
    seen.current = { text, version: versionOf(d.elements), files: Object.keys(d.files).length }
    api.current.addFiles(Object.values(d.files))
    api.current.updateScene({ elements: d.elements, captureUpdate: CaptureUpdateAction.NEVER })
  }, [text, plugin])

  // The plugin keeps pictures as vault files, listed by file id.
  useEffect(() => {
    if (!plugin) return
    let live = true
    for (const [id, target] of Object.entries(first.embedded))
      void picture(target).then((p) => {
        if (live && p && api.current) api.current.addFiles([{ id, dataURL: p.dataURL, mimeType: p.mimeType, created: Date.now() }])
      })
    return () => void (live = false)
  }, [first, plugin, picture])

  return (
    <div data-vault-drawing className="absolute inset-0">
      <Excalidraw
        excalidrawAPI={(a) => (api.current = a as unknown as Api)}
        initialData={{ elements: first.elements as never, appState: { ...first.appState, collaborators: undefined } as never, files: first.files as never, scrollToContent: true }}
        theme={dark ? 'dark' : 'light'}
        viewModeEnabled={plugin}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: null } }}
        onChange={(els, appState, files) => {
          const version = versionOf(els as unknown[])
          const n = Object.keys(files).length
          const s = seen.current
          // The first call is the scene as loaded; panning and selecting leave the version alone. A side panel is
          // narrower than the drawing was made for, so the first view zooms out until all of it shows (never in).
          if (s.version === null) {
            seen.current = { ...s, version, files: n }
            requestAnimationFrame(() => api.current?.scrollToContent(undefined, { fitToContent: true, viewportZoomFactor: 0.9, animate: false }))
            return
          }
          if (plugin) return
          if (version === s.version && n === s.files) return
          const json = serializeAsJSON(els, appState, files, 'local')
          seen.current = { text: json, version, files: n }
          onChange(json)
        }}
      />
    </div>
  )
}
