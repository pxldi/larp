// The ticket tools as the LARP MCP server offers them (shared/tickets.mts): only when a board in trackers.json is open
// to sessions, and the descriptions name those boards. Every call goes to the daemon, which relays it to the app.
import type { TicketBoard } from '../shared/trackers-config.mts'
import { boardsLine, LIST_MAX, TICKET_READS } from '../shared/tickets.mts'

type Tool = { name: string; description: string; inputSchema: { type: string; required?: string[]; properties: Record<string, unknown> } }
type Api = <T>(method: string, path: string, body?: unknown) => Promise<T>

const s = (description: string) => ({ type: 'string', description })

/** The tools for these boards; none without a board. `reads`: only the ones that change nothing (the manager). */
export function ticketTools(boards: readonly TicketBoard[], reads = false): Tool[] {
  if (!boards.length) return []
  const on = boardsLine(boards)
  const board = s(`The board: its name. ${boards.length === 1 ? `Default: ${boards[0].name}.` : 'Default: all (tickets), the key\'s board (others).'}`)
  const all: Tool[] = [
    {
      name: 'tickets',
      description: `Find tickets on the boards LARP holds for the user: ${on}. By words, column and "mine". Gives key, title, column, assignee, and the board's columns.`,
      inputSchema: {
        type: 'object',
        properties: {
          board,
          text: s('Words in the title or description, or a key.'),
          column: s('A column (status) by name.'),
          mine: { type: 'boolean', description: "Only the user's tickets." },
          limit: { type: 'number', description: `Default 30, at most ${LIST_MAX}.` }
        }
      }
    },
    {
      name: 'ticket',
      description: 'Read one ticket by key: title, status, type, assignee, description as text, sub-tasks, links, attachments (addresses only) and the latest comments.',
      inputSchema: {
        type: 'object',
        required: ['key'],
        properties: {
          key: s('Like ABC-12.'),
          comments: { type: 'boolean', description: 'false leaves the comments out.' },
          comments_last: { type: 'number', description: 'How many of the newest comments (default 10, at most 50).' }
        }
      }
    },
    {
      name: 'ticket_create',
      description: `Create a ticket on ${on}. Only when the user asked for it or the work calls for it. The user sees it on the board and in LARP.`,
      inputSchema: {
        type: 'object',
        required: ['title'],
        properties: {
          board,
          title: s('One line.'),
          description: s('Markdown.'),
          type: s('Jira only: Task, Bug, Story … (default Task).'),
          column: s('The column it starts in (default the first).'),
          parent: s('A key: the new ticket becomes its sub-task.')
        }
      }
    },
    {
      name: 'ticket_update',
      description: 'Change a ticket: title, description, priority, labels, assignee, or move it to a column. Only the fields given change.',
      inputSchema: {
        type: 'object',
        required: ['key'],
        properties: {
          key: s('Like ABC-12.'),
          title: s('New title.'),
          description: s('The whole new description (Markdown); it replaces the old one.'),
          priority: { type: ['string', 'null'], description: 'QUEST: low, medium, high, urgent; Jira: its priority names. null clears it.' },
          labels: { type: 'array', items: { type: 'string' }, description: 'The whole new list.' },
          assignee: s('"me", "nobody", or a name.'),
          column: s('Move it to this column (status) by name.')
        }
      }
    },
    {
      name: 'ticket_attach',
      description:
        "Attach local files (pictures, videos, logs) to a ticket: give their paths, LARP reads and uploads them. Up to 10 files of 25 MB each. With comment, a comment that shows the pictures (QUEST) or names the files (Jira) goes with them.",
      inputSchema: {
        type: 'object',
        required: ['key', 'paths'],
        properties: {
          key: s('Like ABC-12.'),
          paths: { type: 'array', items: { type: 'string' }, description: "Absolute, ~/ or relative to this session's folder." },
          comment: s('Optional comment text (Markdown) posted with the files.')
        }
      }
    },
    {
      name: 'ticket_comment',
      description: "Add a comment to a ticket (Markdown). It is posted under the user's board login.",
      inputSchema: { type: 'object', required: ['key', 'text'], properties: { key: s('Like ABC-12.'), text: s('The comment.') } }
    }
  ]
  return reads ? all.filter((t) => (TICKET_READS as readonly string[]).includes(t.name)) : all
}

export const ticketCall = (api: Api, name: string, args: Record<string, unknown>): Promise<unknown> => api('POST', '/tickets/call', { tool: name, args })
