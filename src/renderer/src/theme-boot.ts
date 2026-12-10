// Runs before React: apply the last theme so the first frame is already right.
import { syncScheme } from './themes/apply'

try {
  const mode = localStorage.getItem('theme') ?? 'system'
  const dark = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
} catch {
  /* storage unavailable: React applies the theme from boot() */
}
syncScheme()
