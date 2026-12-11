// The board side of LARP, whatever tracker is behind it (Jira, the demo, later QUEST): tickets,
// columns, comments, activity, and the Tracker interface every provider implements.
import type { ConfluencePage } from './jira.ts'
import type { Session as AgentSession } from './protocol.ts'
import type { CursorFrame, CursorMessage } from './cursors.mts'

export type StatusCategory = 'new' | 'indeterminate' | 'done'

export interface Issue {
  key: string
  summary: string
  statusId: string
  statusName: string
  statusCategory: StatusCategory
  type: string
  priority: string | null
  parent: { key: string; summary: string } | null
  points: number | null
  labels: string[]
  updated: string
  descriptionHtml: string | null
  /** false: assigned to me but not in the active sprint (backlog or a future sprint). */
  inSprint: boolean
  /** A sub-task; `parent` is then its story/task, not the epic. */
  subtask: boolean
  assignee: string | null
  /** Assigned to me. */
  mine: boolean
  /** The tracker's own icons (keys into Snapshot.icons). */
  typeIcon: string | null
  priorityIcon: string | null
  avatar: string | null
  /** The card's cover image, a key into Snapshot.icons (QUEST). */
  cover?: string | null
  /** Items over all of the ticket's checklists (QUEST). */
  checklist?: { done: number; total: number } | null
}

/** A checklist on a ticket (capabilities.checklists). */
export interface Checklist {
  id: string
  name: string
  /** `position`: 0-based place in the list, as QUEST keeps it. */
  items: { id: string; text: string; done: boolean; position: number }[]
}

/** A checklist item's change for the ticket tools; only the fields present. `position` is 0-based within its list. */
export interface ChecklistItemPatch {
  text?: string
  done?: boolean
  position?: number
}

/** A file on a ticket (capabilities.attachments). Its bytes come from `Tracker.attachment()` with the tracker's auth. */
export interface Attachment {
  id: string
  name: string
  /** Bytes. */
  size: number
  /** MIME type. */
  type: string
  /** A picture the viewer can show (PNG, JPEG, GIF, WebP). */
  image: boolean
  width: number | null
  height: number | null
  /** The ticket's cover. */
  cover?: boolean
}

/** A session started from a ticket, for trackers that show on the ticket who works on it. */
export interface SessionLink {
  id: string
  name: string
  branch: string | null
}

export interface Comment {
  id: string
  author: string
  mine: boolean
  /** data: URI of the author's avatar, if it could be loaded. */
  avatar: string | null
  created: string
  html: string
}

/** Something someone else did to one of my tickets since the last refresh. */
export interface Activity {
  key: string
  summary: string
  who: string
  kind: 'comment' | 'status' | 'assigned' | 'change' | 'new'
  text: string
  at: string
}

/** What the ticket tools read beyond the Issue: plain text a session can work with, no HTML. */
export interface TicketDetails {
  /** As the tracker keeps it: Markdown on QUEST, text from the document format on Jira. */
  description: string
  links: { kind: string; title: string | null; url: string | null }[]
  /** `url` needs the board's login to load; the session gets the address only. */
  attachments: { name: string; type: string; size: number; url: string | null }[]
  subtasks: { key: string; summary: string; status: string }[]
  /** Only trackers with checklists (QUEST) give them. */
  checklists?: Checklist[]
}

/** A search of the ticket tools. `statusIds`: a column's statuses. */
export interface TicketQuery {
  text?: string
  statusIds?: string[]
  mine?: boolean
  limit: number
}

/** A ticket the ticket tools create. `statusId`: the column it goes to (else the tracker's first). */
export interface NewTicket {
  title: string
  description?: string
  type?: string
  parent?: string
  statusId?: string
}

/** Fields the ticket tools change; only the ones present. */
export interface TicketPatch {
  title?: string
  description?: string
  priority?: string | null
  labels?: string[]
}

/** A local file the ticket tools upload. */
export interface Upload {
  name: string
  /** MIME type. */
  type: string
  data: Uint8Array
}

/** A file the ticket tools uploaded: `url` loads it with the board's login, `embed` shows it inline in a comment. */
export interface Uploaded {
  name: string
  url: string | null
  image: boolean
  /** Comment text that shows the file (Markdown image on QUEST); null: the tracker shows it on the ticket only. */
  embed: string | null
}

/** A Claude Code session (LARP's own Session). */
export type { Session as AgentSession } from './protocol.ts'

/** Someone a ticket can be assigned to. */
export interface Person {
  accountId: string
  name: string
  avatar: string | null
  me: boolean
}

export interface Column {
  name: string
  statusIds: string[]
  /** Set when the tracker knows it; the board picks the column's icon from it and the name. */
  category?: StatusCategory
}

export interface Sprint {
  id: number
  name: string
  startDate: string | null
  endDate: string | null
  goal: string | null
}

export interface Snapshot {
  /** The tracker this board belongs to (set by the registry). */
  tracker: string
  /** Base URL of the tracker's web UI; relative links in ticket HTML resolve against it. */
  site: string
  boardName: string
  columns: Column[]
  sprint: Sprint | null
  issues: Issue[]
  /** Sub-tasks of the issues on the board (they live inside the parent, not as cards). */
  subtasks: Issue[]
  /** Icon URL -> data: URI (the renderer may only load data: images). */
  icons: Record<string, string>
  fetchedAt: string
}

/** What a tracker returns for its board; the registry adds the tracker id. */
export type BoardData = Omit<Snapshot, 'tracker'>

export interface Boot {
  snapshot: Snapshot | null
  error: string | null
}

export type TrackerKind = 'jira' | 'demo' | (string & {})

/** Extras only some trackers have. */
export interface TrackerCapabilities {
  /** Confluence pages of the tracker's site open as tabs (`confluence()`). */
  confluence: boolean
  /** Tickets have checklists (`checklists()`, `checkItem()`). */
  checklists?: boolean
  /** Tickets can be archived from the board (`archive()`). */
  archive?: boolean
  /** Tickets have files (`attachments()`, `attachment()`). */
  attachments?: boolean
  /** The board shows the other people's pointers and sends mine (`cursors`). */
  cursors?: boolean
}

/** Live pointers on a board (capabilities.cursors), in QUEST's format (shared/cursors.mts). */
export interface TrackerCursors {
  /** Whether a window shows this board: joins its pointers, or leaves them. */
  show(on: boolean): void
  /** This window's pointer. */
  send(frame: CursorFrame): void
  /** The others' pointers; null when the connection dropped and they all went with it. Returns a stop function. */
  listen(fn: (m: CursorMessage | null) => void): () => void
}

/**
 * One ticket system behind a board. Keys look like `PREFIX-123`; a prefix belongs to one tracker only, so a
 * bare key from chat or a link finds its tracker by prefix.
 */
export interface Tracker {
  readonly id: string
  readonly kind: TrackerKind
  /** Shown to the user: "Open in Jira", "Jira not reachable", tab titles when there are several boards. */
  readonly name: string
  /** Base URL of the web UI (Snapshot.site). */
  readonly site: string
  /** Key prefixes this tracker owns ("PROJ"). The registry adds the prefixes it sees in snapshots. */
  readonly prefixes: string[]
  /** A ticket in the browser, with `{key}` where the key goes ("https://x.atlassian.net/browse/{key}"). */
  readonly issueUrl: string
  readonly capabilities: TrackerCapabilities
  /** The board: columns, the current sprint if there is one, my tickets and their sub-tasks. */
  snapshot(): Promise<BoardData>
  /** Any ticket of the tracker, also ones that are not on my board. */
  issue(key: string): Promise<{ issue: Issue; icons: Record<string, string> }>
  /** Move a ticket to a status (a column's statusIds[0]); returns it updated. */
  transition(key: string, statusId: string): Promise<Issue>
  comments(key: string): Promise<Comment[]>
  addComment(key: string, text: string): Promise<Comment>
  createSubtask(parentKey: string, summary: string): Promise<Issue>
  /** People the ticket can be assigned to, matching `query`. */
  assignable(key: string, query: string): Promise<Person[]>
  /** Assign the ticket (an account id, "me", or null for nobody); returns it updated. */
  assign(key: string, accountId: string | null): Promise<Issue>
  /** What others did on a ticket since `since` (for notifications). */
  activity(key: string, summary: string, since: string): Promise<Activity[]>
  /** Trackers that push changes call `changed` when the board should be fetched again; returns a stop function. */
  watch?(changed: () => void): () => void
  /** A Confluence page of the tracker's site (capabilities.confluence). */
  confluence?(url: string): Promise<ConfluencePage>
  /** The ticket's checklists (capabilities.checklists). */
  checklists?(key: string): Promise<Checklist[]>
  /** Tick or untick a checklist item; returns the ticket's checklists. */
  checkItem?(key: string, itemId: string, done: boolean): Promise<Checklist[]>
  /** Put the ticket away (capabilities.archive). */
  archive?(key: string): Promise<void>
  /** The ticket's files (capabilities.attachments). */
  attachments?(key: string): Promise<Attachment[]>
  /** Bytes of one of the ticket's files, or null when it cannot be loaded. `id` comes from `attachments()`. */
  attachment?(key: string, id: string): Promise<{ data: Uint8Array; type: string } | null>
  /** A session was started from the ticket: record it on the ticket. */
  linkSession?(key: string, session: SessionLink): Promise<void>
  /** What a session started from the ticket is asked first; without it, `/ticket KEY`. */
  sessionPrompt?(key: string): Promise<string>
  /** The ticket's text, links, files and sub-tasks (the sessions' ticket tools). */
  details?(key: string): Promise<TicketDetails>
  /** Tickets of the board's project that match; null when the board itself answers that query. */
  search?(q: TicketQuery): Promise<Issue[] | null>
  /** A new ticket on this board. */
  create?(t: NewTicket): Promise<Issue>
  /** Change the ticket's fields; returns it updated. */
  edit?(key: string, patch: TicketPatch): Promise<Issue>
  /** Attach a file to the ticket. */
  upload?(key: string, file: Upload): Promise<Uploaded>
  /**
   * Checklist edits for the ticket tools (capabilities.checklists). Ids are the tracker's own and not tied to a
   * ticket, so callers check that an id belongs to the ticket they act on before they pass it here.
   */
  addChecklist?(key: string, name: string): Promise<Checklist>
  renameChecklist?(id: string, name: string): Promise<Checklist>
  removeChecklist?(id: string): Promise<void>
  /** Adds an item at `position` (0-based; default last); returns the whole list. */
  addItem?(listId: string, text: string, position?: number): Promise<Checklist>
  editItem?(itemId: string, patch: ChecklistItemPatch): Promise<Checklist>
  removeItem?(itemId: string): Promise<Checklist>
  /** The others' pointers on the board, and mine to them (capabilities.cursors). */
  readonly cursors?: TrackerCursors
}

/** A tracker as the renderer sees it. */
export interface TrackerInfo {
  id: string
  kind: TrackerKind
  name: string
  site: string
  prefixes: string[]
  issueUrl: string
  capabilities: TrackerCapabilities
  /** Sessions LARP starts may use this board through LARP's ticket tools (trackers.json `sessions`, default on). */
  sessions?: boolean
}

export interface TrackerList {
  trackers: TrackerInfo[]
  /** trackers.json could not be read; the board shows it instead of the empty state. */
  error: string | null
}

/** The board's IPC (`board:*`): every call names its tracker. */
export interface BoardApi {
  trackers(): Promise<TrackerList>
  onTrackers(cb: (list: TrackerList) => void): () => void
  boot(tracker: string): Promise<Boot>
  refresh(tracker: string): Promise<Snapshot>
  transition(tracker: string, key: string, statusId: string): Promise<Issue>
  comments(tracker: string, key: string): Promise<Comment[]>
  /** Any ticket of the tracker (for previews of keys that are not on my board). */
  issue(tracker: string, key: string): Promise<{ issue: Issue; icons: Record<string, string> }>
  addComment(tracker: string, key: string, text: string): Promise<Comment>
  createSubtask(tracker: string, parentKey: string, summary: string): Promise<Issue>
  assignable(tracker: string, key: string, query: string): Promise<Person[]>
  assign(tracker: string, key: string, accountId: string | null): Promise<Issue>
  /** The explicit "Open in …": the browser. */
  browser(tracker: string, key: string): Promise<void>
  /** Show a ticket in the app (also ones that are not on my board). */
  open(key: string): Promise<void>
  onSnapshot(cb: (tracker: string, s: Snapshot) => void): () => void
  onRefreshing(cb: (tracker: string, busy: boolean) => void): () => void
  onActivity(cb: (tracker: string, events: Activity[]) => void): () => void
  /** Main asks to show a ticket (click on a desktop notification, a link to it). */
  onSelect(cb: (key: string) => void): () => void
  agentSessions(): Promise<{ installed: boolean; sessions: AgentSession[] }>
  /** Show a session in the layout. */
  agentOpen(id?: string): Promise<void>
  onAgentSession(cb: (s: AgentSession) => void): () => void
  onAgentRemoved(cb: (id: string) => void): () => void
  /** Repos to start a session in; `suggested` is the last one used for this ticket, its epic or its project. */
  claudeDirs(
    tracker: string,
    key: string,
    epic: string | null
  ): Promise<{ suggested: string | null; recent: string[]; mode: 'larp' | 'desktop' | 'terminal' }>
  /** `account`: the account to run on; left out, the daemon picks (last used in that repo). */
  startClaude(tracker: string, key: string, epic: string | null, dir: string, account?: string | null): Promise<void>
  /** A session for `key` started in `dir` (New session dialog): remember it for the ticket, its epic and project. */
  claudeUsed(key: string, epic: string | null, dir: string): Promise<void>
  pickDir(): Promise<string | null>
  checklists(tracker: string, key: string): Promise<Checklist[]>
  checkItem(tracker: string, key: string, itemId: string, done: boolean): Promise<Checklist[]>
  archive(tracker: string, key: string): Promise<void>
  attachments(tracker: string, key: string): Promise<Attachment[]>
  /** A picture attachment as a data: URI; `thumb` makes big ones small enough for a grid. */
  attachmentImage(tracker: string, key: string, id: string, thumb: boolean): Promise<string | null>
  /** The explicit open of a file attachment: a temp copy opened with the system's handler. */
  openAttachment(tracker: string, key: string, id: string): Promise<void>
  /** Save a file attachment where the user picks. */
  saveAttachment(tracker: string, key: string, id: string): Promise<void>
  /** Try a QUEST server with a token: who it belongs to and the boards it sees. */
  questProbe(url: string, token: string): Promise<QuestProbe>
  /** Add a QUEST board to trackers.json and start it. */
  questAdd(req: QuestAddRequest): Promise<TrackerList>
  /** Log in to a QUEST server in the browser (loopback OAuth); the handle goes to questAdd. */
  questLogin(url: string): Promise<{ login: string; probe: QuestProbe }>
  /** Stop waiting for a browser login. */
  questCancelLogin(): Promise<void>
  /** Try a Jira site with an email and API token: who it is and the boards it sees. */
  jiraProbe(site: string, email: string, token: string): Promise<JiraProbe>
  /** Add a Jira board to trackers.json and start it. */
  jiraAdd(req: JiraAddRequest): Promise<TrackerList>
  /** Take a tracker out of trackers.json (the settings) and stop it. */
  remove(tracker: string): Promise<TrackerList>
  /** Whether sessions may use the board through LARP's ticket tools. */
  setSessions(tracker: string, on: boolean): Promise<TrackerList>
  /** This window shows the tracker's board (live cursors), or stopped showing it. */
  cursorShow(tracker: string, on: boolean): void
  /** This window's pointer on the board. */
  cursorSend(tracker: string, frame: CursorFrame): void
  /** The others' pointers; `m` null when the connection dropped and they all went. */
  onCursor(cb: (tracker: string, m: CursorMessage | null) => void): () => void
}

export interface QuestProbe {
  me: string
  boards: { id: number; name: string; project: string; projectKey: string }[]
}

export interface QuestAddRequest {
  url: string
  /** A personal token, or `login` from questLogin. */
  token?: string
  login?: string
  board: number
  name: string
}

export interface JiraProbe {
  me: string
  boards: { id: number; name: string; type: string; project: string; projectKey: string }[]
}

export interface JiraAddRequest {
  site: string
  email: string
  token: string
  board: number
  name: string
}
