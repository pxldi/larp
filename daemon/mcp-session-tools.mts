// The session tools as the LARP MCP server offers them (shared/session-tools.mts). Descriptions and schemas stay
// short: every session gets them, so each word is paid for in every session that has them in its context. A tool
// turned off in the settings is not listed at all. The daemon checks and does everything (daemon/session-tools.mts).
import { isSessionTool, SESSION_TOOL_NAMES, type SessionToolName } from '../shared/session-tools.mts'

type Tool = { name: string; description: string; inputSchema: { type: string; required?: string[]; properties: Record<string, unknown> } }
type Api = <T>(method: string, path: string, body?: unknown) => Promise<T>

const s = (description?: string) => (description ? { type: 'string', description } : { type: 'string' })

export const SESSION_TOOLS: Tool[] = [
  {
    name: 'attach_result',
    description:
      "Attach a result to this session in LARP's Results list: a URL (PR, page), a file in this session's folder or the temp folder (screenshot, video, any file; LARP links it, never copies it), or a short text. For results the user should keep, not for every file you touch.",
    inputSchema: { type: 'object', required: ['title'], properties: { title: s(), url: s(), path: s(), text: s() } }
  },
  {
    name: 'open_view',
    description:
      "Open something in this session's side panel in LARP, next to its chat: a web page in its browser (e.g. your dev server), a file at a line, the changes (diff), or reload the page you opened. It never takes focus from the user.",
    inputSchema: {
      type: 'object',
      properties: {
        url: s(),
        path: s(),
        line: { type: 'number' },
        changes: s('A range as git takes it, or "" for the working copy.'),
        reload: { type: 'boolean' }
      }
    }
  },
  {
    name: 'propose_session',
    description:
      'Propose a new LARP session to the user, for separate work you found: a title and a self-contained brief (its first prompt). The user sees a card with Start and Dismiss; nothing starts until they click Start.',
    inputSchema: {
      type: 'object',
      required: ['title', 'brief'],
      properties: { title: s(), brief: s(), dir: s('Folder; default this session’s.'), project: s() }
    }
  },
  {
    name: 'notify',
    description:
      'Tell the user something now. level important also raises a desktop notification: only for something they must act on soon. info shows in LARP only. Not for progress or the end of your turn (LARP shows that).',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: { text: s('One line.'), level: { type: 'string', enum: ['info', 'important'] } }
    }
  }
]

export { isSessionTool, SESSION_TOOL_NAMES }

/** The session tools the user turned off in Settings → Agents. A daemon that cannot say offers all of them. */
export async function sessionToolsOff(api: Api): Promise<string[]> {
  return api<{ toolsOff?: string[] }>('GET', '/config').then((c) => c.toolsOff ?? [], () => [] as string[])
}

/** A call: the daemon does it for the calling session (x-larp-caller), and only for that one. */
export async function sessionToolCall(api: Api, me: string | null, name: SessionToolName, args: Record<string, unknown>): Promise<unknown> {
  if (!me) throw new Error('only sessions started by LARP have these tools')
  return api('POST', `/sessions/${encodeURIComponent(me)}/tool/${name}`, args)
}
