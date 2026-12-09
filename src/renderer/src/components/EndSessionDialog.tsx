import type { Session } from '../../../../shared/protocol'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

/** Asks before ending a session that is in the middle of a turn: the turn is lost with the process. */
export function EndSessionDialog({
  session,
  onClose,
  onEnd
}: {
  session: Session | null
  onClose: () => void
  onEnd: (id: string) => void
}) {
  return (
    <Dialog open={!!session} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-[420px] gap-0 rounded-2xl border-line-strong bg-surface p-0">
        <div className="space-y-2 px-5 pt-4 pb-3">
          <DialogTitle className="text-[15px] font-semibold tracking-[-0.01em]">End {session?.key ?? session?.name}?</DialogTitle>
          <DialogDescription className="text-[12.5px] leading-[1.5] text-fg-2">
            It is working right now. Ending the session stops its process and the turn with it. Resume starts it again
            from the conversation. To stop only the turn, use the stop button in the chat box.
          </DialogDescription>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <button autoFocus onClick={onClose} className="h-8 rounded-lg px-3 text-[12.5px] text-fg-2 hover:bg-surface-2">
            Cancel
          </button>
          <button
            onClick={() => {
              if (session) onEnd(session.id)
              onClose()
            }}
            className="h-8 rounded-lg bg-[var(--bad)] px-3.5 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90"
          >
            End session
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
