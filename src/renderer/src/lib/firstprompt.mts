// How a new session gets its first prompt when pictures come with it, and small rules around pasting. Pure,
// so node --test runs it.

/** The fields of a start request this decides. */
export interface FirstPrompt {
  /** Goes to `claude` as its argument. */
  prompt: string | undefined
  /** The session's name when the prompt does not go in as an argument (the daemon names it after the prompt). */
  name: string | undefined
  /** Typed in once the session is up, with the pictures: `claude` takes pictures only as pasted paths. */
  send: { text: string; images: string[] } | null
}

/**
 * A prompt without pictures starts `claude` as before. With pictures, a plain prompt waits and goes in with
 * them once the session is up. A slash command (`/ticket KEY`) still starts the session; the pictures follow it.
 */
export function firstPrompt(prompt: string | undefined, images: string[]): FirstPrompt {
  const p = prompt?.trim() || undefined
  if (!images.length) return { prompt: p, name: undefined, send: null }
  if (p?.startsWith('/')) return { prompt: p, name: undefined, send: { text: '', images } }
  return { prompt: undefined, name: p ? shortTitle(p) : undefined, send: { text: p ?? '', images } }
}

/** A session name from a prompt: its first line, cut at a word near 48 characters (the daemon's rule). */
export function shortTitle(prompt: string): string {
  const line = prompt.trim().split('\n')[0].replace(/\s+/g, ' ')
  if (line.length <= 48) return line
  const cut = line.slice(0, 48)
  return `${cut.slice(0, cut.lastIndexOf(' ') > 24 ? cut.lastIndexOf(' ') : 48)}…`
}

/** Claude Code's screen is up once its status line has reported (the daemon sets `live` from it). */
export const isReady = (s: { running: boolean; live?: unknown }): boolean => s.running && !!s.live

/** How long after a text field appears a paste counts as the middle click that put the field there. */
export const EARLY_PASTE_MS = 300
export const pasteTooSoon = (mountedAt: number, now: number): boolean => now - mountedAt < EARLY_PASTE_MS

/** Middle button. */
export const isMiddle = (e: { button: number }): boolean => e.button === 1
