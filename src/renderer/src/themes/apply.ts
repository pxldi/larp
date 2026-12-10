// Puts the colour scheme on the page: the schemes' stylesheet once, and <html data-scheme> for the variant the
// current scheme and theme show. theme-boot.ts calls it before the first frame, lib/terms.ts retheme() after
// every theme or scheme change, so the page and the terminals change in the same task.
import { DEFAULT_SCHEME, type Resolved, resolveScheme, schemeCss } from './schemes.mts'

const STYLE_ID = 'larp-schemes'

/** The stored choice (Settings → General → Color scheme), read without lib/prefs.ts so the boot script stays small. */
export function storedScheme(): string {
  try {
    const raw = localStorage.getItem('pref:look.scheme')
    const v = raw == null ? DEFAULT_SCHEME : (JSON.parse(raw) as unknown)
    return typeof v === 'string' ? v : DEFAULT_SCHEME
  } catch {
    return DEFAULT_SCHEME
  }
}

export function syncScheme(id: string = storedScheme()): Resolved {
  const root = document.documentElement
  if (!document.getElementById(STYLE_ID)) {
    const s = document.createElement('style')
    s.id = STYLE_ID
    s.textContent = schemeCss()
    document.head.append(s)
  }
  const r = resolveScheme(id, root.classList.contains('dark'))
  if (r.attr) root.dataset.scheme = r.attr
  else delete root.dataset.scheme
  return r
}
