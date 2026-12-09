// The ticket shown in a popup over the board, when Settings → Board opens tickets that way. One at a time.
import { useSyncExternalStore } from 'react'

export interface PopupTicket {
  tracker: string
  key: string
}

let shown: PopupTicket | null = null
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((l) => l())

export const openTicketPopup = (tracker: string, key: string): void => {
  shown = { tracker, key }
  emit()
}
export const closeTicketPopup = (): void => {
  shown = null
  emit()
}
export const useTicketPopup = (): PopupTicket | null =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => shown
  )
