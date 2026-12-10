// Colour schemes: which variant a scheme and a theme show, that every scheme sets every token LARP has, that
// LARP's own entry matches styles.css, and that text stays readable in every scheme.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { contrast, FROM_ACCENT, FROM_MODE, resolveScheme, SCHEMES, schemeCss, TOKENS } from '../src/renderer/src/themes/schemes.mts'

const CSS = readFileSync(new URL('../src/renderer/src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The custom properties of every rule whose selector is exactly `sel`, in source order. */
function declared(sel: string): Map<string, string> {
  const out = new Map<string, string>()
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  for (const m of CSS.matchAll(new RegExp(`(?:^|\\n)${esc} \\{([^}]*)\\}`, 'g')))
    for (const d of m[1].matchAll(/--([\w-]+):\s*([^;]+);/g)) out.set(d[1], d[2].trim().replace(/\s+/g, ' '))
  return out
}

test('a scheme with both variants follows the theme', () => {
  const light = resolveScheme('catppuccin', false)
  const dark = resolveScheme('catppuccin', true)
  assert.equal(light.variant.name, 'Latte')
  assert.equal(dark.variant.name, 'Mocha')
  assert.equal(light.attr, 'catppuccin-light')
  assert.equal(dark.attr, 'catppuccin-dark')
  assert.equal(light.fallback, false)
})

test("a dark-only scheme in a light window keeps the choice and shows LARP's light palette", () => {
  const r = resolveScheme('nord', false)
  assert.equal(r.scheme.id, 'nord')
  assert.equal(r.fallback, true)
  assert.equal(r.attr, null)
  assert.deepEqual(r.variant.tokens, resolveScheme('larp', false).variant.tokens)
  assert.equal(resolveScheme('nord', true).attr, 'nord-dark')
})

test("LARP's own palette and an unknown id set no attribute", () => {
  assert.equal(resolveScheme('larp', true).attr, null)
  assert.equal(resolveScheme('larp', false).attr, null)
  const r = resolveScheme('no-such-scheme', true)
  assert.equal(r.scheme.id, 'larp')
  assert.equal(r.attr, null)
})

test("LARP's entry is styles.css's palette, and the token list covers every token there", () => {
  const light = declared(':root')
  const dark = new Map([...light, ...declared(':root.dark')])
  assert.deepEqual([...light.keys()].sort(), [...TOKENS].sort(), 'tokens in styles.css :root blocks')
  for (const [mode, css] of [[false, light], [true, dark]] as const) {
    const t = resolveScheme('larp', mode).variant.tokens
    for (const k of TOKENS) assert.equal(t[k], css.get(k), `--${k} (${mode ? 'dark' : 'light'})`)
  }
})

test('every scheme variant sets every token and a full terminal palette', () => {
  const hex = /^#[0-9a-f]{6}$/
  for (const s of SCHEMES)
    for (const v of [s.light, s.dark]) {
      if (!v) continue
      for (const k of TOKENS) assert.ok(v.tokens[k], `${s.id} ${v.mode}: --${k}`)
      assert.equal(Object.keys(v.terminal).length, 21, `${s.id} ${v.mode}: terminal keys`)
      for (const [k, c] of Object.entries(v.terminal))
        if (k !== 'selectionBackground') assert.match(c, hex, `${s.id} ${v.mode}: terminal ${k}`)
      assert.equal(v.terminal.background, v.tokens.surface, `${s.id} ${v.mode}: terminal background is the pane's surface`)
    }
})

test('every scheme variant tells its window, panes and fields apart', () => {
  for (const s of SCHEMES)
    for (const v of [s.light, s.dark]) {
      if (!v) continue
      assert.notEqual(v.tokens.bg, v.tokens.surface, `${s.id} ${v.mode}: bg and surface`)
      assert.notEqual(v.tokens['surface-2'], v.tokens.surface, `${s.id} ${v.mode}: surface-2 and surface`)
      assert.equal(v.mode === 'dark', contrast(v.tokens.text, '#000000') > contrast(v.tokens.text, '#ffffff'), `${s.id} ${v.mode}: light text on dark`)
    }
})

test('text reads at 4.5:1 and muted, accent and status text at 3:1 on every background of every scheme', () => {
  const backs = ['bg', 'surface', 'surface-2', 'surface-hover'] as const
  const need = { 'text': 4.5, 'text-2': 4.5, 'muted': 3, 'accent': 3, 'ok-text': 3, 'warn-text': 3, 'bad-text': 3 } as const
  const fails: string[] = []
  for (const s of SCHEMES)
    for (const v of [s.light, s.dark]) {
      if (!v) continue
      for (const [k, min] of Object.entries(need))
        for (const b of backs) {
          const c = contrast(v.tokens[k as keyof typeof need], v.tokens[b])
          if (c < min) fails.push(`${s.id} ${v.mode}: --${k} on --${b} ${c.toFixed(2)} < ${min}`)
        }
      // Text on an accent fill (buttons, counts). LARP's own white on its dark accent predates the schemes.
      if (s.id !== 'larp') {
        const c = contrast(v.tokens['on-accent'], v.tokens.accent)
        if (c < 3) fails.push(`${s.id} ${v.mode}: --on-accent on --accent ${c.toFixed(2)} < 3`)
      }
    }
  assert.deepEqual(fails, [])
})

test('the schemes stylesheet gives every --s- value styles.css reads, and none for a missing variant', () => {
  const css = schemeCss()
  const wanted = new Set([...CSS.matchAll(/var\(--s-([\w-]+)\)/g)].map((m) => m[1]))
  assert.ok(wanted.size > 20)
  for (const s of SCHEMES)
    for (const mode of ['light', 'dark'] as const) {
      const rule = css.match(new RegExp(`:root\\[data-scheme='${s.id}-${mode}'\\]\\{([^}]*)\\}`))
      if (s.id === 'larp' || !s[mode]) {
        assert.equal(rule, null, `${s.id} ${mode}: no rule`)
        continue
      }
      assert.ok(rule, `${s.id} ${mode}: rule`)
      for (const w of wanted) assert.match(rule[1], new RegExp(`(^|;)--s-${w}:`), `${s.id} ${mode}: --s-${w}`)
    }
  // Tokens derived in styles.css or kept from the mode have no --s- value to drift from.
  for (const t of [...FROM_ACCENT, ...FROM_MODE]) assert.ok(!wanted.has(t), `--s-${t} should not be read`)
  // The intro and the setup keep LARP's own colours.
  assert.match(css, /:where\(:root\[data-scheme\]\) \[data-arrival\]\{--bg:#f6f6f7;/)
  assert.match(css, /:where\(:root\.dark\[data-scheme\]\) \[data-arrival\]\{--bg:#0c0d0f;/)
})
