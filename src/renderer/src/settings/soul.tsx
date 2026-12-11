// Settings → Manager → Soul: the user's own soul.md for the manager (shared/soul.mts), in LARP's config folder. A
// plain editor with Save; the manager's next turn has what was saved. The count is an estimate of what is sent.
import { useEffect, useState } from 'react'
import { FileText, RotateCcw } from 'lucide-react'
import type { SoulState } from '../../../../shared/app'
import { SOUL_MAX, SOUL_WARN_TOKENS, soulText, tokenEstimate } from '../../../../shared/soul.mts'
import { errText, ErrorText } from '../setup/parts'
import { Group } from './ui'

const button =
  'flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] text-fg-2 transition-colors outline-none hover:bg-surface-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 disabled:hover:bg-transparent'

export function SoulEditor() {
  const [soul, setSoul] = useState<SoulState | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [saved, setSaved] = useState(false)
  const text = draft ?? soul?.text ?? ''
  const dirty = !!soul && draft !== null && draft !== soul.text

  const load = (): void => void window.larp.managerSoul().then(setSoul, (e) => setError(errText(e)))
  useEffect(load, [])
  // Back from the editor "Open file" started: show its changes, unless there are unsaved ones here.
  useEffect(() => {
    const back = (): void => {
      if (!dirty) load()
    }
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [dirty])

  const save = (next: string): void => {
    setError(null)
    setBusy(true)
    void window.larp
      .managerSoulSave(next)
      .then(
        (s) => {
          setSoul(s)
          setDraft(null)
          setSaved(true)
          setTimeout(() => setSaved(false), 2500)
        },
        (e) => setError(errText(e))
      )
      .finally(() => setBusy(false))
  }

  const tokens = tokenEstimate(soulText(text))
  const long = tokens > SOUL_WARN_TOKENS
  return (
    <Group
      title="Soul"
      text="Who your manager is for you, what matters and how it works, in your own words. Added to its prompt after LARP's own rules, which it cannot change. Its next turn has what you save. The manager may propose edits as cards; it never writes this file."
    >
      <div className="px-3.5 py-3" data-soul-editor>
        <textarea
          value={text}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 's') {
              e.preventDefault()
              if (dirty && !busy) save(text)
            }
          }}
          disabled={!soul}
          spellCheck={false}
          maxLength={SOUL_MAX}
          rows={16}
          aria-label="Soul"
          className="block min-h-[160px] w-full resize-y rounded-md border border-line bg-surface-2 px-2.5 py-2 font-mono text-[12px] leading-relaxed text-fg outline-none placeholder:text-fg-3 hover:border-line-strong focus:border-[var(--ring)]"
        />
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-fg-3">
          <span data-soul-tokens={tokens} className={long ? 'text-[var(--warn-text)]' : undefined}>
            {tokens ? `About ${tokens.toLocaleString('en')} tokens sent each turn` : 'Nothing sent yet: only headings and comments'}
            <span className="text-fg-3"> · estimate, characters ÷ 4</span>
          </span>
          {soul && !soul.exists && <span>No file yet: this is the template.</span>}
        </div>
        {long && (
          <p data-soul-warning className="mt-1 text-[11.5px] leading-relaxed text-[var(--warn-text)]">
            Over about {SOUL_WARN_TOKENS.toLocaleString('en')} tokens. Every turn of the manager pays for the whole soul; a shorter one costs less.
          </p>
        )}
        <div className="mt-2.5 flex items-center gap-1.5">
          <button
            onClick={() => save(text)}
            disabled={!dirty || busy}
            data-soul-save
            className="flex h-7 items-center rounded-md bg-fg px-3 text-[12px] font-medium text-[var(--bg)] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {saved && !dirty ? 'Saved' : 'Save'}
          </button>
          {dirty && (
            <button onClick={() => setDraft(null)} className={button}>
              Discard
            </button>
          )}
          <div className="flex-1" />
          {resetting ? (
            <span className="flex items-center gap-1.5 text-[12px] text-fg-2" data-soul-reset-confirm>
              Replace the whole file with the template?
              <button
                onClick={() => {
                  setResetting(false)
                  if (soul) save(soul.template)
                }}
                className="h-7 rounded-md bg-surface-2 px-2.5 text-[12px] font-medium text-fg hover:bg-line"
              >
                Reset
              </button>
              <button onClick={() => setResetting(false)} className={button}>
                Cancel
              </button>
            </span>
          ) : (
            <>
              <button onClick={() => setResetting(true)} disabled={!soul || busy} className={button} data-soul-reset>
                <RotateCcw size={12} />
                Reset to template
              </button>
              <button
                onClick={() => void window.larp.managerSoulOpen().then(load, (e) => setError(errText(e)))}
                disabled={!soul}
                className={button}
              >
                <FileText size={12} />
                Open file
              </button>
            </>
          )}
        </div>
        {soul && <div className="mt-1.5 truncate font-mono text-[10.5px] text-fg-3">{soul.path}</div>}
        {error && (
          <div className="mt-2">
            <ErrorText>{error}</ErrorText>
          </div>
        )}
      </div>
    </Group>
  )
}
