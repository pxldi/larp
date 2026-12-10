// Drawings of the Obsidian Excalidraw plugin (`<name>.excalidraw.md`), read for showing only. The plugin keeps the
// scene JSON in a `## Drawing` section, either in a ```json fence or LZString-compressed in a ```compressed-json
// fence (base64, broken into lines). Text elements are also written out in `## Text Elements` (`text ^id`), and
// that section wins over the JSON when the plugin loads the file; pictures are vault files listed in
// `## Embedded Files` (`id: [[path]]`). Writing such a file back would mean keeping all three in step, so the
// panel shows them read only. The view uses the JSON's texts: the plugin writes them on every save, already
// laid out, while the section keeps link brackets. Pure; no node: imports.
import LZString from 'lz-string'

export interface PluginDrawing {
  /** The scene as the plugin stored it (elements, appState, files). */
  scene: { elements?: unknown[]; appState?: Record<string, unknown>; files?: Record<string, unknown> }
  /** File id → vault link target, from `## Embedded Files` (`[[path]]` entries only). */
  embedded: Record<string, string>
  compressed: boolean
}

const COMPRESSED = /\n##? Drawing\n[^`]*```compressed-json\n([\s\S]*?)```/
const PLAIN = /\n##? Drawing\n[^`]*```json\n([\s\S]*?)```/

/** The plugin's decompress: line breaks dropped, then LZString from base64. */
export const decompress = (data: string): string => LZString.decompressFromBase64(data.replace(/[\r\n]/g, '')) ?? ''

/** Read a `.excalidraw.md` file; null when it has no drawing section the panel can read. */
export function parsePluginDrawing(text: string): PluginDrawing | null {
  const t = text.replace(/\r\n/g, '\n')
  const c = COMPRESSED.exec(t)
  const p = c ? null : PLAIN.exec(t)
  const raw = c ? decompress(c[1]) : p ? p[1] : null
  if (!raw) return null
  let scene: PluginDrawing['scene']
  try {
    const json = raw.slice(0, raw.lastIndexOf('}') + 1)
    scene = JSON.parse(json) as PluginDrawing['scene']
  } catch {
    return null
  }
  if (!scene || typeof scene !== 'object') return null
  return { scene, embedded: embeddedFiles(t), compressed: !!c }
}

/** `## Embedded Files`: `<id>: [[path]]` lines. */
function embeddedFiles(t: string): Record<string, string> {
  const start = /^##? Embedded [Ff]iles\n/m.exec(t)
  if (!start) return {}
  const rest = t.slice(start.index + start[0].length)
  const end = rest.search(/^(##? |%%)/m)
  const section = end < 0 ? rest : rest.slice(0, end)
  const out: Record<string, string> = {}
  for (const m of section.matchAll(/^([\w-]+):\s*!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/gm)) out[m[1]] = m[2].trim()
  return out
}
