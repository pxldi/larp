import type { Session } from '../../../../shared/protocol'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

export interface ArchiveAsk {
  session: Session
  /** Open review comments in the session (and its helpers, when they go too). */
  open: number
  archive: () => void
}

/** Asks once before archiving a session whose code review still has open comments. */
export function ArchiveReviewDialog({ ask, onClose }: { ask: ArchiveAsk | null; onClose: () => void }) {
  const s = ask?.session
  const n = ask?.open ?? 0
  return (
    <Dialog open={!!ask} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-archive-review className="max-w-[420px] gap-0 rounded-2xl border-line-strong bg-surface p-0">
        <div className="space-y-2 px-5 pt-4 pb-3">
          <DialogTitle className="text-[15px] font-semibold tracking-[-0.01em]">Archive {s?.key ?? s?.name}?</DialogTitle>
          <DialogDescription className="text-[12.5px] leading-[1.5] text-fg-2">
            Its code review has {n === 1 ? '1 open comment' : `${n} open comments`} that the session has not answered. The review stays in
            wusel, and Unarchive brings the session back.
          </DialogDescription>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <button autoFocus onClick={onClose} className="h-8 rounded-lg px-3 text-[12.5px] text-fg-2 hover:bg-surface-2">
            Cancel
          </button>
          <button
            data-archive-anyway
            onClick={() => {
              ask?.archive()
              onClose()
            }}
            className="h-8 rounded-lg bg-brand px-3.5 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90"
          >
            Archive anyway
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
