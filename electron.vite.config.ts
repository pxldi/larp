import { createReadStream, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

/**
 * Excalidraw's fonts, served from `excalidraw/fonts/` next to index.html (the vault panel points
 * EXCALIDRAW_ASSET_PATH there), so the app never loads them from a CDN; the CSP would refuse that anyway.
 * Xiaolai (Chinese, Japanese and Korean, 13 MB) stays out: text in those scripts falls back to a system font.
 */
function excalidrawFonts(): Plugin {
  const dir = resolve(__dirname, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts')
  const files = (): string[] => {
    const out: string[] = []
    const walk = (d: string): void => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.name === 'Xiaolai') continue
        const p = join(d, e.name)
        if (e.isDirectory()) walk(p)
        else if (e.name.endsWith('.woff2')) out.push(p)
      }
    }
    walk(dir)
    return out
  }
  return {
    name: 'excalidraw-fonts',
    configureServer(server) {
      server.middlewares.use('/excalidraw/fonts', (req, res, next) => {
        const p = resolve(dir, `.${decodeURIComponent((req.url ?? '').split('?')[0])}`)
        if (!p.startsWith(dir + sep) || p.includes(`${sep}Xiaolai${sep}`) || !statSync(p, { throwIfNoEntry: false })?.isFile()) return next()
        res.setHeader('content-type', 'font/woff2')
        createReadStream(p).pipe(res)
      })
    },
    generateBundle() {
      for (const p of files())
        this.emitFile({ type: 'asset', fileName: `excalidraw/fonts/${relative(dir, p).split(sep).join('/')}`, source: readFileSync(p) })
    }
  }
}

/**
 * Excalidraw tries every font on its CDN (esm.sh) after the local copy. The CSP blocks those requests, and
 * Chromium logs one refusal per font each time a drawing opens. This drops the CDN from the list at build time,
 * so no font request leaves the app. The build fails if Excalidraw changes that code, so the patch cannot go stale
 * unnoticed.
 */
function excalidrawNoCdn(): Plugin {
  const push = /\w+\.push\(new URL\(\w+,\s*\w+\.ASSETS_FALLBACK_URL\)\)/
  return {
    name: 'excalidraw-no-cdn',
    transform(code, id) {
      // The build reads the package's dist; `npm run dev` serves it pre-bundled from node_modules/.vite/deps.
      if (!/\/@excalidraw\/excalidraw\/dist\/|\/\.vite\/deps\//.test(id) || !code.includes('ASSETS_FALLBACK_URL')) return null
      if (!push.test(code)) this.error('excalidraw-no-cdn: the font CDN fallback in @excalidraw/excalidraw changed; update the pattern')
      return { code: code.replace(push, 'void 0'), map: null }
    }
  }
}

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    resolve: { alias: { '@': resolve(__dirname, 'src/renderer/src') } },
    plugins: [react(), tailwindcss(), excalidrawFonts(), excalidrawNoCdn()]
  }
})
