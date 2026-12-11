// The review queue in main (shared/review-queue.mts): the app's calls to the daemon's /review routes, and the part
// only main can do, moving a linked ticket on its board when the user accepts a card and back on Undo.
import { ipcMain } from 'electron'
import type { ReviewAction, ReviewDecision } from '../../shared/review-queue.mts'
import { api } from './daemon-client'
import { dailyTickets, moveTicket, moveTicketBack } from './board'

const sid = (id: string): string => `/review/${encodeURIComponent(String(id))}`

export function setupReviewQueue(): void {
  ipcMain.handle('review-list', () => api('GET', '/review'))
  ipcMain.handle('review-act', async (_e, session: string, action: ReviewAction, text?: string) => {
    if (!['accept', 'again', 'discard'].includes(action)) throw new Error(`no action ${action}`)
    const r = await api<{ decision: ReviewDecision; columns?: Record<string, string> }>('POST', `${sid(session)}/${action}`, { text: typeof text === 'string' ? text : '' })
    if (action !== 'accept' || !r.decision.key) return r.decision
    const move = await moveTicket(r.decision.key, r.columns ?? {})
    if (!move.ticket && !move.ticketNote) return r.decision
    return api<ReviewDecision>('PATCH', `/review/decisions/${encodeURIComponent(r.decision.id)}`, move)
  })
  ipcMain.handle('review-undo', async (_e, id: string) => {
    const d = await api<ReviewDecision>('POST', `/review/decisions/${encodeURIComponent(String(id))}/undo`)
    return d.ticket ? { ...d, ticketBack: await moveTicketBack(d.ticket) } : d
  })
  ipcMain.handle('review-settings', () => api('GET', '/review/settings'))
  ipcMain.handle('review-settings-save', (_e, patch: Record<string, unknown>) => api('PUT', '/review/settings', patch))
  ipcMain.handle('review-evening', (_e, refresh: unknown) => api('POST', '/review/evening', { tickets: dailyTickets(), refresh: refresh === true }))
  ipcMain.handle('review-evening-summary', () => api('POST', '/review/evening/summary'))
  ipcMain.handle('review-evening-read', () => api('GET', '/review/evening'))
}
