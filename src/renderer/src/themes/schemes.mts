// Colour schemes: published editor palettes mapped onto LARP's own tokens (styles.css), the terminal and code
// highlighting. A scheme with a light and a dark variant follows the Theme; a dark-only scheme in a light window
// shows LARP's own light palette. Sources and licences per scheme are in README.md next to this file.
//
// Each variant starts from a small palette (`Source`) taken from the scheme's own files; `variant()` derives the
// full token set from it. Where a palette value failed the contrast check (test/schemes.test.mts) the source
// below names the replacement and why.

export type Mode = 'light' | 'dark'

/** The 16 ANSI colours in xterm's order: black red green yellow blue magenta cyan white, then the bright ones. */
const ANSI = [
  'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'
] as const

export type TermTheme = Record<(typeof ANSI)[number] | 'background' | 'foreground' | 'cursor' | 'cursorAccent' | 'selectionBackground', string>

/** Every token a scheme sets, by its CSS name without the leading `--`. styles.css holds LARP's values. */
export const TOKENS = [
  'bg', 'surface', 'surface-2', 'surface-hover', 'border', 'border-strong', 'text', 'text-2', 'muted',
  'accent', 'accent-soft', 'amber', 'blue', 'ok-text', 'warn-text', 'bad-text', 'ok', 'warn', 'bad', 'ring',
  'hover', 'glow', 'shadow-card', 'shadow-hover', 'shadow-lift', 'backdrop', 'shimmer-band',
  'code-keyword', 'code-string', 'code-number', 'code-title', 'code-type', 'code-meta', 'code-add', 'code-del',
  'on-accent'
] as const
export type Token = (typeof TOKENS)[number]

/** Tokens styles.css derives from --accent (so zen's grey accent carries into them); the CSS sets no --s- value. */
export const FROM_ACCENT: readonly Token[] = ['accent-soft', 'ring', 'glow']
/** Tokens that belong to the mode, not the scheme: every scheme keeps LARP's light or dark value. */
export const FROM_MODE: readonly Token[] = ['shadow-card', 'shadow-hover', 'shadow-lift', 'backdrop']

export interface Variant {
  mode: Mode
  /** The variant's own name ("Latte"), shown on the settings card. */
  name: string
  tokens: Record<Token, string>
  terminal: TermTheme
  /** The office window's sky: top and bottom of the gradient. */
  sky: [string, string]
}

export interface Scheme {
  id: string
  name: string
  light?: Variant
  dark: Variant
}

// ---- Colour arithmetic

type RGB = [number, number, number]
export function rgb(hex: string): RGB {
  let h = hex.replace('#', '')
  if (h.length === 3) h = [...h].map((c) => c + c).join('')
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB
}
const hex = (c: RGB): string => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`
/** `a` with `t` (0..1) of `b` mixed in, in sRGB. */
export const mix = (a: string, b: string, t: number): string => {
  const x = rgb(a)
  const y = rgb(b)
  return hex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as RGB)
}
const alpha = (c: string, a: number): string => `rgb(${rgb(c).join(' ')} / ${a})`

const lin = (v: number): number => {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
export const luminance = (c: string): number => {
  const [r, g, b] = rgb(c).map(lin)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** WCAG 2 contrast ratio of two opaque colours. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

// ---- LARP's own palette, as styles.css has it (test/schemes.test.mts checks the two agree)

const LARP_LIGHT: Record<Token, string> = {
  'bg': '#f6f6f7',
  'surface': '#ffffff',
  'surface-2': '#efeff1',
  'surface-hover': '#fafafb',
  'border': 'rgb(15 16 20 / 0.075)',
  'border-strong': 'rgb(15 16 20 / 0.14)',
  'text': '#16171b',
  'text-2': '#4c4f57',
  'muted': '#6f727b',
  'accent': '#c2603f',
  'accent-soft': 'rgb(194 96 63 / 0.1)',
  'amber': '#c98a12',
  'blue': '#5577e0',
  'ok-text': '#1f7a4f',
  'warn-text': '#9a6500',
  'bad-text': '#d13438',
  'ok': '#3fae78',
  'warn': '#e9b02c',
  'bad': '#e5484d',
  'ring': 'rgb(194 96 63 / 0.45)',
  'hover': '#f0f0f3',
  'glow': 'rgb(217 119 87 / 0.07)',
  'shadow-card': '0 1px 1px rgb(16 17 20 / 0.03), 0 1px 3px rgb(16 17 20 / 0.04)',
  'shadow-hover': '0 2px 4px rgb(16 17 20 / 0.04), 0 6px 16px -6px rgb(16 17 20 / 0.12)',
  'shadow-lift': '0 22px 44px -12px rgb(16 17 20 / 0.28), 0 8px 16px -8px rgb(16 17 20 / 0.14)',
  'backdrop': 'rgb(20 21 26 / 0.18)',
  'shimmer-band': 'color-mix(in oklab, currentColor 55%, white)',
  'code-keyword': '#8b6cf0',
  'code-string': '#3fae78',
  'code-number': '#e0962f',
  'code-title': '#5e8cf0',
  'code-type': '#2fb5c4',
  'code-meta': '#e9b02c',
  'code-add': '#3fae78',
  'code-del': '#e5484d',
  'on-accent': '#fff'
}

const LARP_DARK: Record<Token, string> = {
  ...LARP_LIGHT,
  'bg': '#0c0d0f',
  'surface': '#17181b',
  'surface-2': '#121315',
  'surface-hover': '#1c1d21',
  'border': 'rgb(255 255 255 / 0.06)',
  'border-strong': 'rgb(255 255 255 / 0.12)',
  'text': '#ececef',
  'text-2': '#b2b4bb',
  'muted': '#72757d',
  'accent': '#e08a65',
  'accent-soft': 'rgb(224 138 101 / 0.13)',
  'amber': '#e9b02c',
  'blue': '#7f9ff5',
  'ok-text': '#3fae78',
  'warn-text': '#d49a1c',
  'bad-text': '#e5484d',
  'ring': 'rgb(224 138 101 / 0.5)',
  'hover': '#222328',
  'glow': 'rgb(224 138 101 / 0.08)',
  'shadow-card': '0 1px 2px rgb(0 0 0 / 0.3)',
  'shadow-hover': '0 4px 14px -4px rgb(0 0 0 / 0.55)',
  'shadow-lift': '0 28px 56px -12px rgb(0 0 0 / 0.75), 0 10px 20px -8px rgb(0 0 0 / 0.5)',
  'backdrop': 'rgb(0 0 0 / 0.45)',
  'shimmer-band': 'color-mix(in oklab, currentColor 15%, white)'
}

/** LARP's terminal colours (what lib/terms.ts had before schemes). */
function larpTerminal(dark: boolean, t: Record<Token, string>): TermTheme {
  return {
    background: t.surface,
    foreground: t.text,
    cursor: t.accent,
    cursorAccent: t.surface,
    selectionBackground: dark ? 'rgba(224,138,101,0.3)' : 'rgba(194,96,63,0.2)',
    black: dark ? '#1c1d21' : '#16171b',
    brightBlack: '#72757d',
    red: '#e5484d',
    brightRed: '#f2555a',
    green: '#3fae78',
    brightGreen: '#4cc38a',
    yellow: '#e9b02c',
    brightYellow: '#f5c542',
    blue: '#5e8cf0',
    brightBlue: '#7f9ff5',
    magenta: '#8b6cf0',
    brightMagenta: '#a58cf5',
    cyan: '#2fb5c4',
    brightCyan: '#4cc9d6',
    white: dark ? '#b2b4bb' : '#4c4f57',
    brightWhite: dark ? '#ececef' : '#16171b'
  }
}

// ---- Deriving a variant from a scheme's palette

interface Source {
  name: string
  /** Window background (sidebar), the panes and cards on it, a quieter shade for fields and code. */
  bg: string
  surface: string
  surface2: string
  text: string
  text2: string
  muted: string
  accent: string
  red: string
  yellow: string
  green: string
  blue: string
  /** Status colours for text where the fill colour reads too faintly; default: the fill colour. */
  okText?: string
  warnText?: string
  badText?: string
  /** keyword string number title type meta */
  code: [string, string, string, string, string, string]
  /** The scheme's terminal port: the 16 ANSI colours (space separated), then cursor and selection. */
  ansi: string
  cursor: string
  selection: string
  /** The terminal port's foreground, when it differs from `text`. */
  fg?: string
}

function variant(mode: Mode, s: Source): Variant {
  const dark = mode === 'dark'
  const base = dark ? LARP_DARK : LARP_LIGHT
  // The text colour on an accent fill: white, or the scheme's darkest shade when that reads better.
  const ink = [s.bg, s.surface, s.text].sort((a, b) => luminance(a) - luminance(b))[0]
  const onAccent = contrast('#ffffff', s.accent) >= contrast(ink, s.accent) ? '#ffffff' : ink
  const bright = luminance(s.text) > luminance(s.surface) ? s.text : s.surface
  const tokens: Record<Token, string> = {
    'bg': s.bg,
    'surface': s.surface,
    'surface-2': s.surface2,
    'surface-hover': mix(s.surface, s.text, dark ? 0.035 : 0.025),
    'border': alpha(s.text, dark ? 0.08 : 0.1),
    'border-strong': alpha(s.text, dark ? 0.16 : 0.2),
    'text': s.text,
    'text-2': s.text2,
    'muted': s.muted,
    'accent': s.accent,
    'accent-soft': alpha(s.accent, dark ? 0.13 : 0.1),
    'amber': s.yellow,
    'blue': s.blue,
    'ok-text': s.okText ?? s.green,
    'warn-text': s.warnText ?? s.yellow,
    'bad-text': s.badText ?? s.red,
    'ok': s.green,
    'warn': s.yellow,
    'bad': s.red,
    'ring': alpha(s.accent, dark ? 0.5 : 0.45),
    'hover': mix(s.surface, s.text, dark ? 0.07 : 0.05),
    'glow': alpha(s.accent, dark ? 0.08 : 0.07),
    'shadow-card': base['shadow-card'],
    'shadow-hover': base['shadow-hover'],
    'shadow-lift': base['shadow-lift'],
    'backdrop': base.backdrop,
    // The band that sweeps over running text: towards the scheme's brightest colour, as LARP's goes to white.
    'shimmer-band': `color-mix(in oklab, currentColor ${dark ? 15 : 55}%, ${bright})`,
    'code-keyword': s.code[0],
    'code-string': s.code[1],
    'code-number': s.code[2],
    'code-title': s.code[3],
    'code-type': s.code[4],
    'code-meta': s.code[5],
    'code-add': s.green,
    'code-del': s.red,
    'on-accent': onAccent
  }
  const a = s.ansi.trim().split(/\s+/)
  if (a.length !== 16) throw new Error(`${s.name}: ${a.length} ANSI colours`)
  const terminal = {
    // The pane paints --surface around the terminal, so the terminal uses it too: no seam at the edge.
    background: s.surface,
    foreground: s.fg ?? s.text,
    cursor: s.cursor,
    cursorAccent: s.surface,
    selectionBackground: s.selection,
    ...Object.fromEntries(ANSI.map((k, i) => [k, a[i]]))
  } as TermTheme
  const sky: [string, string] = dark ? [mix(s.bg, s.blue, 0.12), mix(s.bg, s.blue, 0.28)] : [mix(s.surface, s.blue, 0.3), mix(s.surface, s.blue, 0.08)]
  return { mode, name: s.name, tokens, terminal, sky }
}

const larp = (mode: Mode): Variant => {
  const t = mode === 'dark' ? LARP_DARK : LARP_LIGHT
  return {
    mode,
    name: mode === 'dark' ? 'Dark' : 'Light',
    tokens: t,
    terminal: larpTerminal(mode === 'dark', t),
    sky: mode === 'dark' ? ['#141c33', '#26304d'] : ['#cfe0f7', '#eef3fb']
  }
}

// ---- The schemes

export const SCHEMES: Scheme[] = [
  { id: 'larp', name: 'LARP', light: larp('light'), dark: larp('dark') },
  {
    id: 'dracula',
    name: 'Dracula',
    dark: variant('dark', {
      name: 'Dracula',
      bg: '#21222c',
      surface: '#282a36',
      surface2: '#21222c',
      text: '#f8f8f2',
      text2: '#d6d6d0', // between Foreground and Comment; the spec has one foreground only
      muted: '#6b7aa9', // Comment #6272a4 reads at 2.7:1 on the hover shade; 6 % towards white
      accent: '#bd93f9',
      red: '#ff5555',
      yellow: '#f1fa8c',
      green: '#50fa7b',
      blue: '#8be9fd',
      code: ['#ff79c6', '#f1fa8c', '#ffb86c', '#50fa7b', '#8be9fd', '#ffb86c'],
      ansi: '#21222c #ff5555 #50fa7b #f1fa8c #bd93f9 #ff79c6 #8be9fd #f8f8f2 #6272a4 #ff6e6e #69ff94 #ffffa5 #d6acff #ff92df #a4ffff #ffffff',
      cursor: '#f8f8f2',
      selection: '#44475a'
    }),
    light: variant('light', {
      name: 'Alucard',
      bg: '#ece9df',
      surface: '#fffbeb',
      surface2: '#dedccf',
      text: '#1f1f1f',
      text2: '#3d3c38', // between Foreground and Comment
      muted: '#6c664b',
      accent: '#644ac9',
      red: '#cb3a2a',
      yellow: '#846e15',
      green: '#14710a',
      blue: '#036a96',
      code: ['#a3144d', '#846e15', '#a34d14', '#14710a', '#036a96', '#a34d14'],
      ansi: '#fffbeb #cb3a2a #14710a #846e15 #644ac9 #a3144d #036a96 #1f1f1f #6c664b #d74c3d #198d0c #9e841a #7862d0 #bf185a #047fb4 #2c2b31',
      cursor: '#1f1f1f',
      selection: '#cfcfde'
    })
  },
  {
    id: 'darcula',
    name: 'Darcula',
    dark: variant('dark', {
      name: 'Darcula',
      // As in the IDE: tool windows #3c3f41 around the editor #2b2b2b.
      bg: '#3c3f41',
      surface: '#2b2b2b',
      surface2: '#313335',
      text: '#bbbbbb',
      text2: '#a9b7c6',
      muted: '#8a8a8a', // the comment grey #808080 reads at 2.7:1 on #3c3f41; 8 % towards white
      accent: '#cc7832',
      red: '#ff6b68',
      yellow: '#ffc66d',
      green: '#6a8759',
      okText: '#779268', // the string green reads at 2.6:1 on #3c3f41; 9 % towards white
      blue: '#6897bb',
      code: ['#cc7832', '#6a8759', '#6897bb', '#ffc66d', '#769aa5', '#bbb529'],
      ansi: '#000000 #f0524f #5c962c #a68a0d #3993d4 #a771bf #00a3a3 #808080 #595959 #ff4050 #4fc414 #e5bf00 #1fb0ff #ed7eed #00e5e5 #ffffff',
      cursor: '#bbbbbb',
      selection: '#214283'
    })
  },
  {
    id: 'catppuccin',
    name: 'Catppuccin',
    light: variant('light', {
      name: 'Latte',
      bg: '#e6e9ef', // Mantle
      surface: '#eff1f5', // Base
      surface2: '#dce0e8', // Crust
      text: '#4c4f69',
      text2: '#5c5f77', // Subtext 1
      muted: '#6c6f85', // Subtext 0; Overlay 2 #7c7f93 reads at 2.99:1 on Crust
      accent: '#8839ef', // Mauve
      red: '#d20f39',
      yellow: '#df8e1d',
      warnText: '#b07017', // Yellow reads at 2.0:1 on Crust; 21 % towards black
      green: '#40a02b',
      okText: '#3a9027', // Green reads at 2.5:1; 10 % towards black
      blue: '#1e66f5',
      code: ['#8839ef', '#40a02b', '#fe640b', '#1e66f5', '#df8e1d', '#ea76cb'],
      ansi: '#5c5f77 #d20f39 #40a02b #df8e1d #1e66f5 #ea76cb #179299 #acb0be #6c6f85 #de293e #49af3d #eea02d #456eff #fe85d8 #2d9fa8 #bcc0cc',
      cursor: '#dc8a78',
      selection: 'rgba(124,127,147,0.3)' // Overlay 2 at 30 %, as the style guide asks
    }),
    dark: variant('dark', {
      name: 'Mocha',
      bg: '#11111b', // Crust
      surface: '#1e1e2e', // Base
      surface2: '#181825', // Mantle
      text: '#cdd6f4',
      text2: '#bac2de',
      muted: '#9399b2',
      accent: '#cba6f7',
      red: '#f38ba8',
      yellow: '#f9e2af',
      green: '#a6e3a1',
      blue: '#89b4fa',
      code: ['#cba6f7', '#a6e3a1', '#fab387', '#89b4fa', '#f9e2af', '#f5c2e7'],
      ansi: '#45475a #f38ba8 #a6e3a1 #f9e2af #89b4fa #f5c2e7 #94e2d5 #a6adc8 #585b70 #f37799 #89d88b #ebd391 #74a8fc #f2aede #6bd7ca #bac2de',
      cursor: '#f5e0dc',
      selection: 'rgba(147,153,178,0.3)'
    })
  },
  {
    id: 'tokyonight',
    name: 'Tokyo Night',
    light: variant('light', {
      name: 'Day',
      bg: '#d0d5e3',
      surface: '#e1e2e7',
      surface2: '#d0d5e3',
      // fg #3760bf reads at 4.0:1 on bg_dark and fg_dark #6172b0 lower; both 7 to 9 % towards black.
      text: '#3257ae',
      text2: '#495893',
      muted: '#6172b0', // fg_dark; the comment colour #848cb5 reads at 2.2:1
      accent: '#2b74d9', // blue #2e7de9 reads at 2.7:1 on bg_dark; 7 % towards black
      red: '#c64343', // red1; red #f52a65 reads at 2.7:1
      yellow: '#8c6c3e',
      green: '#587539',
      blue: '#2e7de9',
      code: ['#7847bd', '#587539', '#b15c00', '#2e7de9', '#188092', '#007197'],
      ansi: '#b4b5b9 #f52a65 #587539 #8c6c3e #2e7de9 #9854f1 #007197 #6172b0 #a1a6c5 #ff4774 #5c8524 #a27629 #358aff #a463ff #007ea8 #3760bf',
      cursor: '#3760bf',
      selection: '#b7c1e3',
      fg: '#3760bf'
    }),
    dark: variant('dark', {
      name: 'Night',
      bg: '#16161e',
      surface: '#1a1b26',
      surface2: '#16161e',
      text: '#c0caf5',
      text2: '#a9b1d6',
      muted: '#737aa2', // dark5; the comment colour #565f89 reads at 2.8:1
      accent: '#7aa2f7',
      red: '#f7768e',
      yellow: '#e0af68',
      green: '#9ece6a',
      blue: '#7aa2f7',
      code: ['#9d7cd8', '#9ece6a', '#ff9e64', '#7aa2f7', '#2ac3de', '#7dcfff'],
      ansi: '#15161e #f7768e #9ece6a #e0af68 #7aa2f7 #bb9af7 #7dcfff #a9b1d6 #414868 #ff899d #9fe044 #faba4a #8db0ff #c7a9ff #a4daff #c0caf5',
      cursor: '#c0caf5',
      selection: '#283457'
    })
  },
  {
    id: 'rosepine',
    name: 'Rosé Pine',
    light: variant('light', {
      name: 'Dawn',
      bg: '#faf4ed', // Base
      surface: '#fffaf3', // Surface
      surface2: '#f2e9e1', // Overlay
      text: '#464261',
      text2: '#625e7d', // between Text and Subtle: Subtle #797593 reads at 3.7:1 on Overlay
      muted: '#797593', // Subtle; Muted #9893a5 reads at 2.5:1
      accent: '#b4637a', // Love; Rose #d7827e reads at 2.4:1
      red: '#b4637a',
      yellow: '#ea9d34',
      warnText: '#b47928', // Gold reads at 1.9:1; 23 % towards black
      green: '#286983', // Pine: Rosé Pine has no green, its terminal port uses Pine for it
      blue: '#56949f',
      code: ['#286983', '#ea9d34', '#ea9d34', '#d7827e', '#56949f', '#907aa9'],
      ansi: '#f2e9e1 #b4637a #286983 #ea9d34 #56949f #907aa9 #d7827e #575279 #9893a5 #b4637a #286983 #ea9d34 #56949f #907aa9 #d7827e #575279',
      cursor: '#cecacd',
      selection: '#dfdad9',
      fg: '#575279'
    }),
    dark: variant('dark', {
      name: 'Main',
      bg: '#191724', // Base
      surface: '#1f1d2e', // Surface
      surface2: '#191724',
      text: '#e0def4',
      text2: '#908caa',
      muted: '#716d88', // Muted #6e6a86 reads at 2.9:1 on the hover shade; 2 % towards white
      accent: '#ebbcba', // Rose
      red: '#eb6f92',
      yellow: '#f6c177',
      green: '#9ccfd8', // Foam: Pine #31748f is too dark for status text on Base
      blue: '#9ccfd8',
      code: ['#31748f', '#f6c177', '#f6c177', '#ebbcba', '#9ccfd8', '#c4a7e7'],
      ansi: '#26233a #eb6f92 #31748f #f6c177 #9ccfd8 #c4a7e7 #ebbcba #e0def4 #6e6a86 #eb6f92 #31748f #f6c177 #9ccfd8 #c4a7e7 #ebbcba #e0def4',
      cursor: '#524f67',
      selection: '#403d52'
    })
  },
  {
    id: 'gruvbox',
    name: 'Gruvbox',
    light: variant('light', {
      name: 'Light',
      bg: '#f2e5bc', // bg0_s
      surface: '#fbf1c7', // bg0
      surface2: '#ebdbb2', // bg1
      text: '#3c3836',
      text2: '#504945', // fg2
      muted: '#7c6f64', // fg4; gray #928374 reads at 2.7:1 on bg_s
      accent: '#af3a03',
      red: '#9d0006',
      yellow: '#b57614',
      warnText: '#aa6f13', // yellow reads at 2.8:1 on bg_s; 6 % towards black
      green: '#79740e',
      blue: '#076678',
      code: ['#9d0006', '#79740e', '#8f3f71', '#79740e', '#b57614', '#427b58'],
      ansi: '#fbf1c7 #cc241d #98971a #d79921 #458588 #b16286 #689d6a #7c6f64 #928374 #9d0006 #79740e #b57614 #076678 #8f3f71 #427b58 #3c3836',
      cursor: '#3c3836',
      selection: '#bdae93'
    }),
    dark: variant('dark', {
      name: 'Dark',
      bg: '#1d2021', // bg0_h
      surface: '#282828', // bg0
      surface2: '#1d2021',
      text: '#ebdbb2',
      text2: '#bdae93', // fg3
      muted: '#928374',
      accent: '#fe8019',
      red: '#fb4934',
      yellow: '#fabd2f',
      green: '#b8bb26',
      blue: '#83a598',
      code: ['#fb4934', '#b8bb26', '#d3869b', '#b8bb26', '#fabd2f', '#8ec07c'],
      ansi: '#282828 #cc241d #98971a #d79921 #458588 #b16286 #689d6a #a89984 #928374 #fb4934 #b8bb26 #fabd2f #83a598 #d3869b #8ec07c #ebdbb2',
      cursor: '#ebdbb2',
      selection: '#665c54'
    })
  },
  {
    id: 'solarized',
    name: 'Solarized',
    light: variant('light', {
      name: 'Light',
      bg: '#eee8d5', // base2
      surface: '#fdf6e3', // base3
      surface2: '#eee8d5',
      // base00 #657b83 (body text) reads at 3.6:1 on base2; base02 and base01, Solarized's darker greys, clear it.
      text: '#073642',
      text2: '#4d636a', // base01 #586e75 reads at 4.4:1 on base2; a touch towards base02
      muted: '#657b83',
      accent: '#268bd2',
      red: '#dc322f',
      yellow: '#b58900',
      warnText: '#a57d00', // yellow reads at 2.6:1 on base2; 9 % towards black
      green: '#859900',
      okText: '#798b00', // green reads at 2.6:1 on base2; 9 % towards black
      blue: '#268bd2',
      code: ['#859900', '#2aa198', '#2aa198', '#268bd2', '#b58900', '#cb4b16'],
      ansi: '#073642 #dc322f #859900 #b58900 #268bd2 #d33682 #2aa198 #eee8d5 #002b36 #cb4b16 #586e75 #657b83 #839496 #6c71c4 #93a1a1 #fdf6e3',
      cursor: '#657b83',
      selection: '#eee8d5',
      fg: '#657b83'
    }),
    dark: variant('dark', {
      name: 'Dark',
      bg: '#00212b', // base03, a little darker: Solarized has no shade below its background
      surface: '#002b36', // base03
      surface2: '#00212b',
      text: '#93a1a1', // base1, the emphasis grey; body text base0 is the terminal's
      text2: '#839496', // base0
      muted: '#64787f', // base01 #586e75 reads at 2.7:1 on base03; 7 % towards white
      accent: '#268bd2',
      red: '#dc322f',
      yellow: '#b58900',
      green: '#859900',
      blue: '#268bd2',
      code: ['#859900', '#2aa198', '#2aa198', '#268bd2', '#b58900', '#cb4b16'],
      ansi: '#073642 #dc322f #859900 #b58900 #268bd2 #d33682 #2aa198 #eee8d5 #002b36 #cb4b16 #586e75 #657b83 #839496 #6c71c4 #93a1a1 #fdf6e3',
      cursor: '#839496',
      selection: '#073642',
      fg: '#839496'
    })
  },
  {
    id: 'everforest',
    name: 'Everforest',
    light: variant('light', {
      name: 'Light',
      bg: '#efebd4', // bg_dim
      surface: '#fdf6e3', // bg0
      surface2: '#f4f0d9', // bg1
      text: '#5c6a72',
      text2: '#5c6a72',
      muted: '#7a8879', // grey1 #939f91 reads at 2.3:1, grey2 #829181 at 2.8:1; grey2 6 % towards black
      // green #8da101 reads at 2.4:1 on bg_dim; 12 % towards black. The other text colours the same way.
      accent: '#7c8e01',
      red: '#f85552',
      badText: '#e9504d',
      yellow: '#dfa000',
      warnText: '#ae7d00',
      green: '#8da101',
      okText: '#7c8e01',
      blue: '#3a94c5',
      code: ['#f85552', '#8da101', '#df69ba', '#8da101', '#dfa000', '#35a77c'],
      ansi: '#5c6a72 #f85552 #8da101 #dfa000 #3a94c5 #df69ba #35a77c #e6e2cc #5c6a72 #f85552 #8da101 #dfa000 #3a94c5 #df69ba #35a77c #e6e2cc',
      cursor: '#5c6a72',
      selection: '#eaedc8'
    }),
    dark: variant('dark', {
      name: 'Dark',
      bg: '#232a2e', // bg_dim
      surface: '#2d353b', // bg0
      surface2: '#232a2e',
      text: '#d3c6aa',
      text2: '#9da9a0', // grey2
      muted: '#859289', // grey1
      accent: '#a7c080',
      red: '#e67e80',
      yellow: '#dbbc7f',
      green: '#a7c080',
      blue: '#7fbbb3',
      code: ['#e67e80', '#a7c080', '#d699b6', '#a7c080', '#dbbc7f', '#83c092'],
      ansi: '#475258 #e67e80 #a7c080 #dbbc7f #7fbbb3 #d699b6 #83c092 #d3c6aa #475258 #e67e80 #a7c080 #dbbc7f #7fbbb3 #d699b6 #83c092 #d3c6aa',
      cursor: '#d3c6aa',
      selection: '#543a48'
    })
  },
  {
    id: 'kanagawa',
    name: 'Kanagawa',
    light: variant('light', {
      name: 'Lotus',
      bg: '#e7dba0', // lotusWhite4
      surface: '#f2ecbc', // lotusWhite3
      surface2: '#e7dba0',
      text: '#545464', // lotusInk1
      text2: '#43436c', // lotusInk2
      muted: '#7b7a72', // lotusGray3 #8a8980 reads at 2.5:1 on lotusWhite4; 11 % towards black
      accent: '#4d699b', // lotusBlue4
      red: '#c84053',
      yellow: '#77713f',
      green: '#6f894e',
      okText: '#69824a', // lotusGreen reads at 2.8:1; 5 % towards black
      blue: '#4d699b',
      code: ['#624c83', '#6f894e', '#b35b79', '#4d699b', '#597b75', '#cc6d00'],
      ansi: '#1f1f28 #c84053 #6f894e #77713f #4d699b #b35b79 #597b75 #545464 #8a8980 #d7474b #6e915f #836f4a #6693bf #624c83 #5e857a #43436c',
      cursor: '#43436c',
      selection: '#c9cbd1'
    }),
    dark: variant('dark', {
      name: 'Wave',
      bg: '#16161d', // sumiInk0
      surface: '#1f1f28', // sumiInk3
      surface2: '#16161d',
      text: '#dcd7ba', // fujiWhite
      text2: '#c8c093', // oldWhite
      muted: '#727169', // fujiGray
      accent: '#7e9cd8', // crystalBlue
      red: '#c34043', // autumnRed
      badText: '#c44447', // autumnRed reads at 2.99:1 on the hover shade; 2 % towards white
      yellow: '#dca561',
      green: '#98bb6c', // springGreen
      blue: '#7e9cd8',
      code: ['#957fb8', '#98bb6c', '#d27e99', '#7e9cd8', '#7aa89f', '#ffa066'],
      ansi: '#16161d #c34043 #76946a #c0a36e #7e9cd8 #957fb8 #6a9589 #c8c093 #727169 #e82424 #98bb6c #e6c384 #7fb4ca #938aa9 #7aa89f #dcd7ba',
      cursor: '#c8c093',
      selection: '#2d4f67'
    })
  },
  {
    id: 'nord',
    name: 'Nord',
    dark: variant('dark', {
      name: 'Nord',
      bg: '#272c36', // nord0, a little darker: Nord has no shade below Polar Night 0
      surface: '#2e3440', // nord0
      surface2: '#272c36',
      text: '#eceff4', // nord6
      text2: '#d8dee9', // nord4
      muted: '#7c879c', // nord.vim's comment colour #616e88 reads at 2.2:1; 17 % towards white
      accent: '#88c0d0', // nord8
      red: '#bf616a',
      badText: '#c36c74', // nord11 reads at 2.8:1 on the hover shade; 7 % towards white
      yellow: '#ebcb8b',
      green: '#a3be8c',
      blue: '#81a1c1',
      code: ['#81a1c1', '#a3be8c', '#b48ead', '#88c0d0', '#8fbcbb', '#5e81ac'],
      ansi: '#3b4252 #bf616a #a3be8c #ebcb8b #81a1c1 #b48ead #88c0d0 #e5e9f0 #4c566a #bf616a #a3be8c #ebcb8b #81a1c1 #b48ead #8fbcbb #eceff4',
      cursor: '#d8dee9',
      selection: '#4c566a',
      fg: '#d8dee9'
    })
  },
  {
    id: 'onedark',
    name: 'One Dark',
    dark: variant('dark', {
      name: 'One Dark',
      bg: '#21252b',
      surface: '#282c34',
      surface2: '#21252b',
      text: '#abb2bf', // mono-1
      text2: '#9299a6', // mono-2 #828997 reads at 3.7:1 on the hover shade; 38 % towards mono-1
      muted: '#767c87', // the comment grey #5c6370 reads at 2.2:1; 16 % towards white
      accent: '#528bff',
      red: '#e06c75',
      yellow: '#e5c07b',
      green: '#98c379',
      blue: '#61afef',
      code: ['#c678dd', '#98c379', '#d19a66', '#61afef', '#e5c07b', '#56b6c2'],
      ansi: '#2c323c #e06c75 #98c379 #e5c07b #61afef #c678dd #56b6c2 #5c6370 #3e4452 #e06c75 #98c379 #e5c07b #61afef #c678dd #56b6c2 #abb2bf',
      cursor: '#528bff', // the editor's cursor (Atom's syntax accent); the port's #5c6370 reads at 2.3:1
      selection: '#3e4452'
    })
  }
]

export const DEFAULT_SCHEME = 'larp'

/** What a scheme choice shows in a light or dark window. */
export interface Resolved {
  scheme: Scheme
  /** The variant shown; LARP's own when the scheme has no variant for this mode. */
  variant: Variant
  /** The scheme is dark-only and the window is light: LARP's light palette shows instead. */
  fallback: boolean
  /** `<id>-<mode>`, the value of <html data-scheme>; null for LARP's own palette. */
  attr: string | null
}

export function resolveScheme(id: string, dark: boolean): Resolved {
  const scheme = SCHEMES.find((s) => s.id === id) ?? SCHEMES[0]
  const own = dark ? scheme.dark : scheme.light
  const variant = own ?? larp(dark ? 'dark' : 'light')
  const isLarp = scheme.id === DEFAULT_SCHEME || !own
  return { scheme, variant, fallback: !own, attr: isLarp ? null : `${scheme.id}-${variant.mode}` }
}

const block = (sel: string, vars: [string, string][]): string => `${sel}{${vars.map(([k, v]) => `${k}:${v}`).join(';')}}`

/**
 * The stylesheet theme-boot.ts puts in the page: each variant's values as private `--s-` properties under
 * `<html data-scheme="<id>-<mode>">`. styles.css maps them onto the real tokens. The intro and the setup
 * (`[data-arrival]`) keep LARP's own colours whatever the scheme.
 */
export function schemeCss(): string {
  const out: string[] = []
  for (const s of SCHEMES) {
    if (s.id === DEFAULT_SCHEME) continue
    for (const v of [s.light, s.dark]) {
      if (!v) continue
      const vars: [string, string][] = TOKENS.filter((t) => !FROM_ACCENT.includes(t) && !FROM_MODE.includes(t)).map((t) => [`--s-${t}`, v.tokens[t]])
      vars.push(['--s-sky', `linear-gradient(${v.sky[0]}, ${v.sky[1]})`], ['--s-sky-flat', v.sky[1]])
      out.push(block(`:root[data-scheme='${s.id}-${v.mode}']`, vars))
    }
  }
  const pin = (t: Record<Token, string>): [string, string][] => TOKENS.map((k) => [`--${k}`, t[k]])
  // Kept at the specificity of one attribute, so zen's block in styles.css still applies to these screens.
  out.push(block(':where(:root[data-scheme]) [data-arrival]', pin(LARP_LIGHT)))
  out.push(block(':where(:root.dark[data-scheme]) [data-arrival]', pin(LARP_DARK)))
  return out.join('\n')
}
