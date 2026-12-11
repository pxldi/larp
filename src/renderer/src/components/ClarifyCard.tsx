// The questions a brief leaves open (shared/clarify.mts), as one card in New session: a field per question, its
// suggested answers as chips that fill the field. Empty fields are left out of the brief. Enter starts.
import { useEffect, useRef } from 'react'
import type { Question } from '../../../../shared/clarify.mts'

export function ClarifyCard({
  questions,
  answers,
  setAnswers,
  onStart
}: {
  questions: Question[]
  answers: string[]
  setAnswers: (a: string[]) => void
  onStart: () => void
}) {
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => first.current?.focus(), [])
  const set = (i: number, v: string): void => setAnswers(questions.map((_, j) => (j === i ? v : (answers[j] ?? ''))))
  return (
    <div data-clarify-card={questions.length} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-surface-2/40 px-3.5 py-3">
      {questions.map((q, i) => {
        const a = answers[i] ?? ''
        return (
          <div key={i} data-clarify-question={i} className="flex flex-col gap-1.5">
            <label htmlFor={`clarify-${i}`} className="text-[12.5px] leading-[1.4] font-medium text-fg">
              {q.q}
            </label>
            {q.options.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {q.options.map((o) => {
                  const on = a === o
                  return (
                    <button
                      key={o}
                      type="button"
                      data-clarify-option={o}
                      aria-pressed={on}
                      onClick={() => set(i, on ? '' : o)}
                      className={[
                        'max-w-full truncate rounded-full border px-2 py-0.5 text-[11.5px] transition-colors',
                        on ? 'border-brand/60 bg-brand-soft text-fg' : 'border-line text-fg-2 hover:border-line-strong hover:text-fg'
                      ].join(' ')}
                    >
                      {o}
                    </button>
                  )
                })}
              </div>
            )}
            <input
              id={`clarify-${i}`}
              ref={i === 0 ? first : undefined}
              value={a}
              onChange={(e) => set(i, e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                e.preventDefault()
                onStart()
              }}
              placeholder={q.options.length ? 'Pick one or type your answer' : 'Your answer'}
              className="h-8 w-full rounded-lg border border-line bg-surface-2/60 px-2.5 text-[12.5px] text-fg outline-none placeholder:text-fg-3 focus:border-[var(--ring)]"
            />
          </div>
        )
      })}
    </div>
  )
}
