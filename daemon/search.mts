// Full-text search over every session's transcript: what was asked and answered, newest sessions first.
import { stat, readFile } from 'node:fs/promises'
import type { SearchHit, Session } from '../shared/protocol.ts'
import type { AgentCli } from './agent-cli.mts'
import { type LineParser, preview } from './transcript.mts'
import { larpNote, noteText } from '../shared/manager-note.mts'

type Text = { id: string; at: string; k: 'user' | 'assistant'; text: string; larp?: true }
const cache = new Map<string, { mtime: number; texts: Text[] }>()

/** `manager`: LARP's own messages in its chat are searched as the chat shows them, without ids or instructions. */
async function texts(path: string | null, parser: () => LineParser, manager = false): Promise<Text[]> {
  if (!path) return []
  const st = await stat(path).catch(() => null)
  if (!st || st.size > 80_000_000) return []
  const key = manager ? `manager:${path}` : path
  const hit = cache.get(key)
  if (hit && hit.mtime === st.mtimeMs) return hit.texts
  const out: Text[] = []
  const parse = parser()
  for (const line of (await readFile(path, 'utf8')).split('\n')) {
    if (!line.trim()) continue
    for (const it of parse(line)) {
      if ((it.k !== 'user' && it.k !== 'assistant') || !it.text) continue
      const note = manager && it.k === 'user' ? larpNote(it.text) : null
      out.push(note ? { id: it.id, at: it.at, k: it.k, text: noteText(note), larp: true } : { id: it.id, at: it.at, k: it.k, text: it.text })
    }
  }
  cache.set(key, { mtime: st.mtimeMs, texts: out })
  return out
}

function snippet(raw: string, needle: string): string {
  // Markdown marks are noise in a one-line preview.
  const text = preview(raw, Infinity)
  const at = Math.max(0, text.toLowerCase().indexOf(needle))
  const len = needle.length
  const from = Math.max(0, at - 60)
  const to = Math.min(text.length, at + len + 100)
  return `${from ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`
}

export async function search(sessions: Session[], q: string, cliOf: (s: Session) => AgentCli, limit = 40): Promise<SearchHit[]> {
  const needle = q.trim().toLowerCase()
  if (needle.length < 2) return []
  const hits: SearchHit[] = []
  const newest = [...sessions].sort((a, b) => Date.parse(b.statusAt ?? b.createdAt) - Date.parse(a.statusAt ?? a.createdAt))
  for (const s of newest) {
    const cli = cliOf(s)
    const all = await texts(cli.transcriptPath(s), () => cli.parser(), !!s.manager)
    for (let i = all.length - 1; i >= 0 && hits.length < limit; i--) {
      const t = all[i]
      const at = t.text.toLowerCase().indexOf(needle)
      if (at >= 0) hits.push({ session: s.id, item: t.id, at: t.at, k: t.k, snippet: snippet(t.text, needle), ...(t.larp ? { larp: true as const } : {}) })
    }
    if (hits.length >= limit) break
  }
  return hits
}
