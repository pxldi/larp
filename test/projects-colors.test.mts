// Project colours (lib/projectcolors.mts) in every colour scheme variant: each one shows on the sidebar's
// background, and no two of them look alike.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COLORS } from '../shared/projects.mts'
import { PROJECT_COLOR } from '../src/renderer/src/lib/projectcolors.mts'
import { contrast, rgb, SCHEMES, type Variant } from '../src/renderer/src/themes/schemes.mts'

type Lab = [number, number, number]
const lin = (v: number): number => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const unlin = (v: number): number => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
function oklab(hex: string): Lab {
  const [r, g, b] = rgb(hex).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function hexOf([L, A, B]: Lab): string {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, unlin(v)))).toString(16).padStart(2, '0')).join('')
}

/** A PROJECT_COLOR value with the variant's tokens: `oklch(from var(--x) l max(c, C) H)`, clipped to sRGB. */
function resolve(expr: string, v: Variant): string {
  const m = expr.match(/^oklch\(from var\(--([\w-]+)\) l max\(c, ([\d.]+)\) (\d+)\)$/)
  assert.ok(m, `cannot read ${expr}`)
  const base = v.tokens[m[1] as keyof Variant['tokens']]
  assert.match(base, /^#[0-9a-f]{6}$/, `--${m[1]} is a hex colour`)
  const [L, a, b] = oklab(base)
  const c = Math.max(Math.hypot(a, b), Number(m[2]))
  const h = (Number(m[3]) * Math.PI) / 180
  return hexOf([L, c * Math.cos(h), c * Math.sin(h)])
}
const dist = (x: string, y: string): number => {
  const a = oklab(x)
  const b = oklab(y)
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

const variants = SCHEMES.flatMap((s) => [s.light, s.dark].filter((v): v is Variant => !!v).map((v) => ({ id: `${s.id} ${v.mode}`, v })))

// 2.2:1: the mark always sits next to the project's name, which says what the colour only repeats.
test('every project colour shows on the sidebar background of every scheme variant (2.2:1)', () => {
  const low: string[] = []
  for (const { id, v } of variants)
    for (const c of COLORS) {
      const k = contrast(resolve(PROJECT_COLOR[c], v), v.tokens.bg)
      if (k < 2.2) low.push(`${id} ${c} ${k.toFixed(2)}`)
    }
  assert.deepEqual(low, [])
})

test('no two project colours look alike in any scheme variant', () => {
  const close: string[] = []
  for (const { id, v } of variants) {
    const hex = COLORS.map((c) => [c, resolve(PROJECT_COLOR[c], v)] as const)
    for (let i = 0; i < hex.length; i++)
      for (let j = i + 1; j < hex.length; j++) {
        const d = dist(hex[i][1], hex[j][1])
        if (d < 0.07) close.push(`${id} ${hex[i][0]}/${hex[j][0]} ${d.toFixed(3)}`)
      }
  }
  assert.deepEqual(close, [])
})
