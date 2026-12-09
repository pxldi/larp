// The intro's hat is drawn from copies of build/larp.svg's shapes, so a changed icon must change the hat too.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('..', import.meta.url)
const svg = readFileSync(new URL('build/larp.svg', root), 'utf8')
const hat = readFileSync(new URL('src/renderer/src/intro/hat.tsx', root), 'utf8')
const flat = (d: string): string => d.replace(/\s+/g, '')

test('every hat path is a path of the icon, in the same colour', () => {
  const paths = [...hat.matchAll(/d: '([^']+)',?\s*fill: '([^']+)'/g)]
  assert.equal(paths.length, 4)
  for (const [, d, fill] of paths) assert.ok(svg.includes(`<path d="${d}" fill="${fill}"/>`), `${d.slice(0, 20)}… ${fill}`)
})

test('the eyes, their glints and the resting mouth match the icon', () => {
  const eyes = [
    ...hat.matchAll(/\{ cx: ([\d.]+), cy: ([\d.]+), rx: ([\d.]+), ry: ([\d.]+), glint: \{ cx: ([\d.]+), cy: ([\d.]+), r: ([\d.]+) \} \}/g)
  ]
  assert.equal(eyes.length, 2)
  for (const [, cx, cy, rx, ry, gx, gy, r] of eyes) {
    assert.ok(svg.includes(`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#1b1c20"/>`), `eye at ${cx}`)
    assert.ok(svg.includes(`<circle cx="${gx}" cy="${gy}" r="${r}" fill="#fff"/>`), `glint at ${gx}`)
  }
  const rest = hat.match(/rest: '([^']+)'/)![1]
  const mouth = svg.match(/<path d="([^"]+)" fill="none" stroke="#1b1c20" stroke-width="([\d.]+)"/)!
  assert.equal(flat(rest), flat(mouth[1]))
  assert.match(hat, new RegExp(`mouth: \\{ width: ${mouth[2]} \\}`))
})
