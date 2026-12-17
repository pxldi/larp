import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import type { OmpDialog, OmpDialogAnswer } from '../../../../shared/omp.mts'

const field = 'w-full rounded-lg border border-line-strong bg-surface-2 px-2.5 py-2 text-[13px] text-fg outline-none focus-visible:border-brand'
const button = 'rounded-lg border border-line-strong px-3 py-1.5 text-[12px] font-medium text-fg-2 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50'

export function OmpPromptCard({ session, dialog, focused, onDone }: {
  session: string
  dialog: OmpDialog
  focused: boolean
  onDone?: () => void
}) {
  const title = useId()
  const details = useId()
  const form = useRef<HTMLFormElement>(null)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const confirm = dialog.method === 'confirm'
  const text = dialog.method === 'input' || dialog.method === 'editor'
  const allow = (answer: OmpDialogAnswer): void => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setFailed(false)
    void window.larp.answerOmpDialog(session, dialog.id, answer).then(() => onDone?.(), () => {
      pending.current = false
      setBusy(false)
      setFailed(true)
    })
  }
  useEffect(() => {
    if (focused) form.current?.querySelector<HTMLElement>('[data-omp-focus]')?.focus()
  }, [focused])

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (text) allow(String(new FormData(event.currentTarget).get('answer') ?? ''))
  }
  return (
    <form
      ref={form}
      aria-labelledby={title}
      aria-describedby={dialog.message ? details : undefined}
      aria-busy={busy}
      data-omp-dialog={dialog.method}
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        allow(confirm ? false : null)
      }}
      className={`mb-2 rounded-xl border bg-surface p-3 ${dialog.approval ? 'border-[var(--warn)]/50' : 'border-line-strong'}`}
    >
      <div className="text-[11px] text-fg-3">{dialog.approval ? 'Oh My Pi approval' : 'Oh My Pi'}</div>
      <h3 id={title} className="mt-0.5 text-[13px] font-medium break-words text-fg">{dialog.title}</h3>
      {dialog.message && <p id={details} className="mt-1 max-h-40 overflow-auto text-[12px] whitespace-pre-wrap [overflow-wrap:anywhere] text-fg-2">{dialog.message}</p>}
      {dialog.method === 'select' && (
        <div className="mt-2 grid max-h-52 gap-1 overflow-auto">
          {dialog.options?.map((option, i) => (
            <button type="button" key={i} disabled={busy} onClick={() => allow(option)} className={`${button} text-left break-words`}>
              {option}
            </button>
          ))}
        </div>
      )}
      {text && (
        <div className="mt-2">
          {dialog.method === 'editor' && !dialog.secret ? (
            <textarea name="answer" aria-labelledby={title} data-omp-focus="" disabled={busy} defaultValue={dialog.prefill} placeholder={dialog.placeholder} rows={4} className={field} />
          ) : (
            <input name="answer" aria-labelledby={title} data-omp-focus="" disabled={busy} type={dialog.secret ? 'password' : 'text'} autoComplete="off" defaultValue={dialog.secret ? '' : dialog.prefill} placeholder={dialog.placeholder} className={field} />
          )}
        </div>
      )}
      <div className="mt-2 flex justify-end gap-1.5">
        <button type="button" data-omp-focus={text ? undefined : ''} disabled={busy} onClick={() => allow(confirm ? false : null)} className={button}>
          {confirm && dialog.approval ? 'Decline' : 'Cancel'}
        </button>
        {confirm && <button type="button" disabled={busy} onClick={() => allow(true)} className={button}>{dialog.approval ? 'Allow' : 'Confirm'}</button>}
        {text && <button type="submit" disabled={busy} className={button}>Submit</button>}
      </div>
      {failed && <p role="alert" className="mt-2 text-[12px] text-[var(--bad-text)]">Could not send this answer. Try again if Oh My Pi still shows the prompt.</p>}
    </form>
  )
}
