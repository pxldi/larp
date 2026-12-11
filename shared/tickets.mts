// LARP's ticket tools for sessions: names, which ones write, and the size limits. The MCP server lists them for
// the boards in trackers.json whose "Sessions may use this board" switch is on; the app runs every call, because
// only the app holds the board logins (src/main/board/tickets.mts). The daemon relays (daemon/tickets.mts).
import type { TicketBoard } from './trackers-config.mts'

export const TICKET_READS = ['tickets', 'ticket'] as const
export const TICKET_WRITES = ['ticket_create', 'ticket_update', 'ticket_comment', 'ticket_attach', 'ticket_checklist'] as const
export const TICKET_TOOL_NAMES: readonly string[] = [...TICKET_READS, ...TICKET_WRITES]

export const isTicketTool = (n: unknown): n is string => typeof n === 'string' && TICKET_TOOL_NAMES.includes(n)
export const isTicketWrite = (n: unknown): boolean => typeof n === 'string' && (TICKET_WRITES as readonly string[]).includes(n)

/** A ticket's description and each comment are cut here; one read must not fill the session's context. */
export const TEXT_CAP = 12_000
export const COMMENT_CAP = 2_000
/** Search results per call: the default and the most. */
export const LIST_DEFAULT = 30
export const LIST_MAX = 100

/** ticket_checklist: item changes per call. Each is one request to the board, and the relay waits 60 s for all. */
export const CHECKLIST_OPS = 200
/** QUEST's limits for an item's text and a checklist's name. */
export const ITEM_TEXT_MAX = 1000
export const CHECKLIST_NAME_MAX = 200

/** ticket_attach: files per call, and bytes per file (QUEST takes 25 MB). */
export const ATTACH_FILES = 10
export const ATTACH_BYTES = 25 * 1024 * 1024

/** A file ticket_attach uploads, as the daemon checked it: absolute, a regular file, not too big. */
export interface AttachFile {
  path: string
  name: string
  size: number
}

const TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  log: 'text/plain',
  json: 'application/json',
  csv: 'text/csv',
  zip: 'application/zip'
}
/** The MIME type a file is uploaded with, by its extension. */
export const typeOf = (name: string): string => TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream'

/** "DD (QUEST, DD-…)", for tool descriptions and errors. */
export const boardLine = (b: Pick<TicketBoard, 'name' | 'kind' | 'prefixes'>): string =>
  `${b.name} (${[b.kind === 'jira' ? 'Jira' : 'QUEST', ...b.prefixes.map((p) => `${p}-…`)].join(', ')})`

export const boardsLine = (list: readonly Pick<TicketBoard, 'name' | 'kind' | 'prefixes'>[]): string => list.map(boardLine).join('; ')

/** What a write did, for the toast that names the session: "commented on DD-12". */
export interface TicketWrite {
  board: string
  key: string
  what: string
}

/** One call from the daemon to the app, and the app's answer. */
export interface TicketCallMsg {
  id: string
  tool: string
  args: Record<string, unknown>
  by: { id: string; name: string }
}
export type TicketAnswerMsg = { id: string; ok: true; result: unknown; wrote?: TicketWrite } | { id: string; ok: false; error: string }

/** Text cut at `n` characters with a note saying so. */
export const capText = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n)}\n… (cut: ${t.length - n} more characters)` : t)
