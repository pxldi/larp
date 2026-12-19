// Where dictated words go in the composer.

/** Text into a textarea's value at its cursor (over a selection), a space either side where words would touch. */
export function insertAt(value: string, start: number, end: number, text: string): { value: string; caret: number } {
  const a = value.slice(0, start)
  const b = value.slice(end)
  const pre = a && !/\s$/.test(a) ? ' ' : ''
  const post = b && !/^\s/.test(b) ? ' ' : ''
  return { value: a + pre + text + post + b, caret: (a + pre + text).length }
}
