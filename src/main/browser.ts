// Opens a login page in the person's browser. WUSEL_BROWSER names another program for it (the offscreen
// recordings use a script that follows the redirects without a window).
import { execFile } from 'node:child_process'
import { shell } from 'electron'

export async function openBrowser(url: string): Promise<void> {
  if (!/^https?:\/\//.test(url)) throw new Error('Only web pages open in the browser')
  const alt = process.env.WUSEL_BROWSER
  if (alt) {
    execFile(alt, [url], { timeout: 60_000 }, () => {})
    return
  }
  await shell.openExternal(url)
}
