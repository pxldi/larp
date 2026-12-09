import { useEffect, useState } from 'react'
import type { Session } from '../../../../shared/protocol'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'

/** Name and (ticket) key of a session. */
export function RenameDialog({
  session,
  onClose,
  onSave
}: {
  session: Session | null
  onClose: () => void
  onSave: (name: string, key: string | null) => void
}) {
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  useEffect(() => {
    if (!session) return
    setName(session.name)
    setKey(session.key ?? '')
  }, [session])
  const save = (): void => onSave(name, key.trim() ? key.trim().toUpperCase() : null)
  const field =
    'h-9 w-full rounded-lg border border-line bg-surface-2/60 px-3 text-[13px] text-fg outline-none placeholder:text-fg-3 focus:border-[var(--ring)]'
  return (
    <Dialog open={!!session} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-[420px] gap-0 rounded-2xl border-line-strong bg-surface p-0">
        <div className="space-y-3 px-5 pt-4 pb-3">
          <DialogTitle className="text-[15px] font-semibold tracking-[-0.01em]">Rename session</DialogTitle>
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            placeholder="Name"
            className={field}
          />
          <input
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            placeholder="Ticket key (optional), e.g. PROJ-123"
            className={`${field} font-mono`}
          />
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <button onClick={onClose} className="h-8 rounded-lg px-3 text-[12.5px] text-fg-2 hover:bg-surface-2">
            Cancel
          </button>
          <button onClick={save} className="h-8 rounded-lg bg-fg text-[var(--bg)] hover:opacity-90 px-3.5 text-[12.5px] font-medium transition-opacity">
            Save
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
