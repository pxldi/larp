// How the chat shows Claude Code's own dialogs (shared/screen.mts reads them as a form or a dialog): what a select
// row offers, which way to step to a value, and the card's hint. Pure, tested in test/dialogcard.test.mts.
import type { Dialog, Form, FormRow } from '../../../../shared/screen.mts'

/**
 * The values of the selects LARP has seen, in Claude Code's order (←/→ step through them and wrap). Recorded from
 * 2.1.345's auto mode setup. A select not listed here offers only its current value and the two steps.
 */
const KNOWN: Record<string, string[]> = {
  'How you use Claude here': ['Mixed', 'Work', 'Open source', 'Hobby']
}

/** What a select row offers: the recorded values, with the one on screen kept when it is new. */
export function selectOptions(r: FormRow): string[] {
  const known = KNOWN[r.label] ?? []
  return r.value && !known.includes(r.value) ? [...known, r.value] : known.length ? known : r.value ? [r.value] : []
}

/** Which way is shorter from `from` to `to` in a list that wraps: 1 (→) or -1 (←); 0 when there is nothing to do. */
export function stepToward(options: string[], from: string | null, to: string): 1 | -1 | 0 {
  const a = options.indexOf(from ?? '')
  const b = options.indexOf(to)
  // Either one unknown: step right and read the screen again.
  if (a < 0 || b < 0) return 1
  if (a === b) return 0
  const right = (b - a + options.length) % options.length
  return right <= options.length - right ? 1 : -1
}

/** The rows the form card lists as settings; the action rows ("Continue") are its buttons. */
export const settingRows = (f: Form): FormRow[] => f.rows.filter((r) => r.control !== 'action')
export const actionRows = (f: Form): FormRow[] => f.rows.filter((r) => r.control === 'action')

/** A row that stands on its own in a paragraph: a list item or a link. */
const OWN_ROW = /^(?:[·•\-*]\s|\d+[.)]\s|https?:\/\/)/

/**
 * The dialog's text as the card shows it: paragraphs, with the rows Claude Code wrapped to the terminal's width
 * joined again. List items and links keep their own rows. No rules.
 */
export function dialogParagraphs(d: Pick<Dialog, 'body'>): string[][] {
  const out: string[][] = []
  let para: string[] = []
  const end = (): void => {
    if (para.length) out.push(para)
    para = []
  }
  for (const raw of d.body) {
    if (/^\s*[─━╌▔]{10,}\s*$/.test(raw)) continue
    const l = raw.trim()
    if (!l) end()
    else if (!para.length || OWN_ROW.test(l) || /^https?:\/\//.test(para[para.length - 1])) para.push(l)
    else para[para.length - 1] += ` ${l}`
  }
  end()
  return out
}

/** The form's paragraph as one text: Claude Code wraps it to the terminal's width. */
export const formText = (f: Pick<Form, 'body'>): string =>
  f.body
    .map((l) => l.trim())
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
