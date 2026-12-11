// What a project's colour (shared/projects.mts COLORS) is on screen: a hue of its own, at the lightness and
// chroma of the colour scheme's blue (--blue), so the marks sit in each scheme like its own colours do. Hues and not
// the scheme's own green and red: some schemes use one colour for two of those (Rosé Pine's blue and green).
// test/projects-colors.test.mts checks that the six stay apart and show on the sidebar in every scheme variant.
// Zen greys them (styles.css, .pc-mark). Project marks are squares; status dots are round.
import type { ProjectColor } from '../../../../shared/projects.mts'

/** OKLCH hue per colour. */
export const HUE: Record<ProjectColor, number> = { blue: 255, violet: 305, teal: 195, green: 145, orange: 65, red: 20 }
/** Chroma at least this, so a greyish scheme blue still gives colours that tell apart. */
export const MIN_CHROMA = 0.1

export const PROJECT_COLOR = Object.fromEntries(
  Object.entries(HUE).map(([c, h]) => [c, `oklch(from var(--blue) l max(c, ${MIN_CHROMA}) ${h})`])
) as Record<ProjectColor, string>

export const COLOR_NAME: Record<ProjectColor, string> = {
  blue: 'Blue',
  violet: 'Violet',
  teal: 'Teal',
  green: 'Green',
  orange: 'Orange',
  red: 'Red'
}
