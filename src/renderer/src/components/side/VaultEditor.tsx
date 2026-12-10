// The vault's Markdown editor: CodeMirror 6 with Markdown highlighting, in the app's colours. Loaded with
// React.lazy from Vault.tsx, so CodeMirror stays out of the main bundle until a note is edited. The text it
// starts with is the note's; a reload from disk mounts a new editor (Vault.tsx changes its key).
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { drawSelection, EditorView, keymap, placeholder } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { useEffect, useRef } from 'react'

const look = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'transparent', fontSize: '13px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6', padding: '14px 0' },
  '.cm-content': { caretColor: 'var(--accent)', padding: '0 20px', maxWidth: '820px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--accent-soft) !important' },
  '.cm-placeholder': { color: 'var(--muted)' }
})

const marks = HighlightStyle.define([
  { tag: t.heading1, fontWeight: '650', fontSize: '1.25em' },
  { tag: t.heading2, fontWeight: '650', fontSize: '1.12em' },
  { tag: [t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: '650' },
  { tag: t.strong, fontWeight: '650' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--accent)' },
  { tag: t.monospace, color: 'var(--text-2)', backgroundColor: 'var(--surface-2)' },
  { tag: t.quote, color: 'var(--text-2)', fontStyle: 'italic' },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: 'var(--muted)' },
  { tag: t.special(t.meta), color: 'var(--text-2)' }
])

/**
 * YAML frontmatter as one muted block. Plain Markdown reads its last key line and the closing `---` as a setext
 * heading. A `---` first line with no closing line makes the whole note frontmatter, as it does while one is typed.
 */
const frontmatter = {
  defineNodes: [{ name: 'Frontmatter', block: true, style: t.special(t.meta) }],
  parseBlock: [
    {
      name: 'Frontmatter',
      before: 'HorizontalRule',
      parse(cx: { lineStart: number; nextLine(): boolean; prevLineEnd(): number; addElement(e: unknown): void; elt(type: string, from: number, to: number): unknown }, line: { text: string }) {
        if (cx.lineStart !== 0 || line.text.trimEnd() !== '---') return false
        let closed = false
        while (!closed && cx.nextLine()) closed = line.text.trimEnd() === '---'
        const end = closed ? cx.lineStart + line.text.length : cx.prevLineEnd()
        if (closed) cx.nextLine()
        cx.addElement(cx.elt('Frontmatter', 0, end))
        return true
      }
    }
  ]
}

export default function VaultEditor({
  text,
  onChange,
  onSave
}: {
  text: string
  onChange: (text: string) => void
  /** Ctrl+S: save now instead of after the pause. */
  onSave: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const cb = useRef({ onChange, onSave })
  cb.current = { onChange, onSave }
  useEffect(() => {
    const view = new EditorView({
      parent: box.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          markdown({ base: markdownLanguage, extensions: [frontmatter as never] }),
          syntaxHighlighting(marks),
          placeholder('Write in Markdown. [[Note]] links to another note.'),
          keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (cb.current.onSave(), true) }, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cb.current.onChange(u.state.doc.toString())
          }),
          look
        ]
      })
    })
    view.focus()
    return () => view.destroy()
    // The editor owns the text from here on; a new text comes with a new key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return <div ref={box} data-vault-editor className="absolute inset-0 overflow-hidden" />
}
