// A toast for every ticket a session changed through Atlas ADE's ticket tools, naming the session, so the user sees what
// sessions write on the board. Mounted once in App.
import { useEffect } from 'react'
import { toast } from 'sonner'

export function TicketChangeToasts() {
  useEffect(
    () =>
      window.larp.onTicketChange((e) => {
        toast(`${e.byName} ${e.what}`, {
          description: e.board,
          duration: 8000,
          action: { label: 'Open', onClick: () => void window.board.open(e.key) }
        })
      }),
    []
  )
  return null
}
