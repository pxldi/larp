// Spend per session and day from Claude Code's transcripts (shared/costs.mts). Each file is read once and then only
// its new end, so asking again costs a stat per file. A reply's usage counts once per message id, also when the
// daemon reads history again after a resume. Subagents write their own files next to the transcript.
import { open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { addTally, addUsage, dayOf, type Tally, usageOf, zero } from '../shared/costs.mts'

interface FileState {
  offset: number
  rest: string
  ids: Set<string>
  days: Map<string, Tally>
}

/** A transcript's subagent files: `<transcript without .jsonl>/subagents/*.jsonl`. */
async function subagentFiles(transcript: string): Promise<string[]> {
  const dir = join(transcript.replace(/\.jsonl$/, ''), 'subagents')
  const names = await readdir(dir).catch(() => [] as string[])
  return names.filter((n) => n.endsWith('.jsonl')).map((n) => join(dir, n))
}

export class CostLedger {
  private files = new Map<string, FileState>()

  /** One file's tallies by day, after reading what was added to it since the last call. */
  private async file(path: string): Promise<Map<string, Tally>> {
    const st = await stat(path).catch(() => null)
    let f = this.files.get(path)
    if (!st) return f?.days ?? new Map()
    // Rewritten from the start (smaller than what was read): read it again.
    if (!f || st.size < f.offset) {
      f = { offset: 0, rest: '', ids: new Set(), days: new Map() }
      this.files.set(path, f)
    }
    if (st.size === f.offset) return f.days
    const h = await open(path, 'r')
    try {
      const buf = Buffer.alloc(st.size - f.offset)
      const { bytesRead } = await h.read(buf, 0, buf.length, f.offset)
      f.offset += bytesRead
      const text = f.rest + buf.subarray(0, bytesRead).toString('utf8')
      const lines = text.split('\n')
      // The last piece may be a line still being written.
      f.rest = lines.pop() ?? ''
      for (const line of lines) {
        const u = usageOf(line)
        if (!u || f.ids.has(u.msg)) continue
        f.ids.add(u.msg)
        const day = dayOf(u.at)
        const t = f.days.get(day) ?? zero()
        addUsage(t, u.model, u.usage)
        f.days.set(day, t)
      }
    } finally {
      await h.close()
    }
    return f.days
  }

  /**
   * A session's spend by day: its transcript and its subagents'. Files untouched since `from` (epoch ms) are not
   * read at all, so an old archive costs a stat per file.
   */
  async session(transcript: string, from: number): Promise<Map<string, Tally>> {
    const out = new Map<string, Tally>()
    for (const p of [transcript, ...(await subagentFiles(transcript))]) {
      if (!this.files.has(p)) {
        const st = await stat(p).catch(() => null)
        if (!st || st.mtimeMs < from) continue
      }
      for (const [day, t] of await this.file(p)) {
        const sum = out.get(day) ?? zero()
        addTally(sum, t)
        out.set(day, sum)
      }
    }
    return out
  }
}
