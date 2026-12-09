// LARP_DEMO=1: a made-up team board and Confluence page, for screenshots and trying LARP
// without a Jira account. Nothing leaves the machine and no real data is read or written.
// LARP_DEMO=2 adds a second, smaller board (prefix SIDE, no Confluence) to try several trackers.
import type {
  Activity,
  Attachment,
  BoardData,
  Comment,
  Issue,
  Person,
  StatusCategory,
  Tracker,
  TrackerCapabilities
} from '../../../shared/board'
import type { ConfluencePage } from '../../../shared/jira'
import { bodyHtml } from './adf-html.mts'
import { CHECK, desk, dusk, PLANT } from './pixels.mts'
import { appEnv } from '../../../shared/env.mts'

export const DEMO = appEnv('DEMO') === '1' || appEnv('DEMO') === '2'
export const DEMO_SITE = 'https://acme.atlassian.net'

const columns = [
  { name: 'Proposed', statusIds: ['1'] },
  { name: 'On Hold', statusIds: ['2'] },
  { name: 'Planned', statusIds: ['3'] },
  { name: 'In Progress', statusIds: ['4'] },
  { name: 'In Review', statusIds: ['5'] },
  { name: 'Done', statusIds: ['6'] }
]
const cat: Record<string, StatusCategory> = { '1': 'new', '2': 'new', '3': 'new', '4': 'indeterminate', '5': 'indeterminate', '6': 'done' }
const statusName = Object.fromEntries(columns.map((c) => [c.statusIds[0], c.name]))
const hours = (h: number): string => new Date(Date.now() - h * 3_600_000).toISOString()

const ART_PATH = '/rest/api/3/attachment/content/'
/** The demo's ticket files: bytes made on first use, metadata, and the ticket numbers they are attached to. */
const ART: { id: string; name: string; type: string; make: () => Buffer; cover?: boolean; on: number[] }[] = [
  { id: '9001', name: 'empty-board.png', type: 'image/png', make: desk, cover: true, on: [117] },
  { id: '9002', name: 'image.png', type: 'image/png', make: () => CHECK, on: [117] },
  { id: '9003', name: 'image.png', type: 'image/png', make: () => PLANT, on: [117] },
  { id: '9004', name: 'download.png', type: 'image/png', make: dusk, on: [117, 118] },
  {
    id: '9005',
    name: 'palette.txt',
    type: 'text/plain',
    make: () => Buffer.from('Empty board art\n\nWall #5c5668, floor #7a4e30, accent #3c7860\n'),
    on: [117]
  }
]
const artOf = (key: string): typeof ART => ART.filter((a) => a.on.some((n) => key.endsWith(`-${n}`)))
const artBytes = new Map<string, Buffer>()
const art = (id: string): Buffer | null => {
  const a = ART.find((x) => x.id === id)
  if (!a) return null
  if (!artBytes.has(id)) artBytes.set(id, a.make())
  return artBytes.get(id)!
}

/** The demo board's tickets, with keys `<prefix>-101` …; the links in them point at the demo site. */
function demoData(P: string, site: string) {
  const epics = {
    api: { key: `${P}-12`, summary: 'Public API v2' },
    billing: { key: `${P}-30`, summary: 'Self-serve billing' },
    infra: { key: `${P}-41`, summary: 'CI and infrastructure' }
  }

  const mk = (n: number, summary: string, status: string, extra: Partial<Issue> = {}): Issue => ({
      key: `${P}-${n}`,
      summary,
      statusId: status,
      statusName: statusName[status],
      statusCategory: cat[status],
      type: 'Task',
      priority: 'Medium',
      parent: null,
      points: null,
      labels: [],
      updated: hours(n % 30),
      descriptionHtml: null,
      inSprint: true,
      subtask: false,
      assignee: 'Alex Morgan',
      mine: true,
      typeIcon: null,
      priorityIcon: null,
      avatar: null,
      ...extra
    })

  const describe = (context: string, goal: string, criteria: string[]): string =>
    `<p><strong>Context:</strong> ${context}</p><p><strong>Goal:</strong> ${goal}</p><p><strong>Acceptance criteria:</strong></p><ul>${criteria
      .map((c) => `<li>${c}</li>`)
      .join('')}</ul><p>Design notes: <a href="${site}/wiki/spaces/ENG/pages/1001/API+rate+limits">API rate limits</a></p>`

  const issues: Issue[] = [
    mk(101, 'Rate limit the public API per token', '4', {
      type: 'Story',
      parent: epics.api,
      points: 5,
      priority: 'High',
      descriptionHtml: describe(
        'Single customers can currently exhaust the API for everybody.',
        'Every token gets its own budget; going over it returns 429 with a Retry-After header.',
        ['Budgets per plan in config', '429 with Retry-After', 'Metrics per token on the dashboard', 'Load test with 10k requests/min']
      )
    }),
    mk(102, 'Flaky upload test in CI', '4', { type: 'Bug', parent: epics.infra, points: 2 }),
    mk(103, 'Invoice PDF export', '5', { parent: epics.billing, points: 3 }),
    mk(104, 'Dark mode for the settings page', '3', { points: 2, priority: 'Low' }),
    mk(105, 'Webhooks for subscription changes', '3', { type: 'Story', parent: epics.billing, points: 5 }),
    mk(106, 'Upgrade Postgres to 17', '2', { parent: epics.infra, points: 3 }),
    mk(107, 'Pagination for /v2/orders', '1', { parent: epics.api, points: 2 }),
    mk(108, 'Remove the legacy v1 endpoints', '1', { parent: epics.api, inSprint: false }),
    mk(109, 'Cache warm-up after deploys', '6', { parent: epics.infra, points: 1 }),
    mk(110, 'SSO for the admin console', '1', { type: 'Story', inSprint: false, priority: 'High' }),
    // Pictures like a card imported from another board: a cover, two images in the description with the same
    // file name, more pictures and a plain file as attachments.
    mk(117, 'Pixel art for the empty board', '3', {
      points: 2,
      labels: ['art'],
      cover: `${site}${ART_PATH}9001`,
      descriptionHtml: `<p>First pass at the empty board. Small sprites, so check them at 400 %.</p><p><img src="${site}${ART_PATH}9002" alt="image.png"> <img src="${site}${ART_PATH}9003" alt="image.png"></p>`
    }),
    // A description as Jira stores it (ADF), shown through the same converter as a real Jira ticket.
    mk(118, 'Put the internal GitLab behind the login', '3', {
      parent: epics.infra,
      points: 3,
      descriptionHtml: bodyHtml(gitlabAdf(P, site), gitlabRendered(P, site), site)
    })
  ]

  const sub = (n: number, parent: Issue, summary: string, status: string): Issue =>
    mk(n, summary, status, { subtask: true, type: 'Subtask', parent: { key: parent.key, summary: parent.summary } })
  const subtasks: Issue[] = [
    sub(111, issues[0], 'Token bucket in the gateway', '6'),
    sub(112, issues[0], 'Budgets per plan in config', '6'),
    sub(113, issues[0], '429 responses with Retry-After', '4'),
    sub(114, issues[0], 'Grafana panel per token', '1'),
    sub(115, issues[2], 'PDF template', '6'),
    sub(116, issues[2], 'Email the invoice', '5')
  ]

  const comments: Record<string, Comment[]> = {
    // Jira writes attached pictures in comments as a thumbnail inside a link to the file; a picture it cannot
    // place (an old mockup) stays a placeholder.
    [`${P}-117`]: [
      {
        id: '3',
        author: 'Sam Rivera',
        mine: false,
        avatar: null,
        created: hours(2),
        html: `<p>The plant reads well at 2×. Earlier version for comparison: <img src="${site}/images/old/mockup.png" alt="old-mockup.png"></p><p><a href="${site}/secure/attachment/9003/9003_image.png"><img src="${site}/secure/thumbnail/9003/image.png" alt="image.png"></a></p>`
      }
    ],
    [`${P}-118`]: [
      {
        id: '4',
        author: 'Sam Rivera',
        mine: false,
        avatar: null,
        created: hours(3),
        html: bodyHtml(commentAdf, commentRendered, site) ?? ''
      }
    ],
    [`${P}-101`]: [
      {
        id: '1',
        author: 'Sam Rivera',
        mine: false,
        avatar: null,
        created: hours(5),
        html: '<p>Could we start with the free plan only? That is where the abuse comes from.</p>'
      },
      { id: '2', author: 'Alex Morgan', mine: true, avatar: null, created: hours(4), html: '<p>Yes, the budgets are per plan anyway, so it is one line in the config.</p>' }
    ]
  }

  return { epics, mk, sub, issues, subtasks, comments }
}

type Adf = Record<string, unknown>
const text = (t: string, ...marks: (string | Adf)[]): Adf => ({
  type: 'text',
  text: t,
  ...(marks.length ? { marks: marks.map((m) => (typeof m === 'string' ? { type: m } : m)) } : {})
})
const para = (...content: Adf[]): Adf => ({ type: 'paragraph', content })
const code = (t: string): Adf => text(t, 'code')
const task = (state: 'TODO' | 'DONE', ...content: Adf[]): Adf => ({ type: 'taskItem', attrs: { localId: '', state }, content })
const cell = (type: 'tableHeader' | 'tableCell', ...content: Adf[]): Adf => ({ type, attrs: {}, content: [para(...content)] })

/** Inline code with asterisks, a task list, a table, a code block, a picture and links, as Jira stores them. */
function gitlabAdf(P: string, site: string): Adf {
  return {
    type: 'doc',
    version: 1,
    content: [
      para(
        text('Proposal:', 'strong'),
        text(' every GitLab path needs a login (no exceptions for '),
        code('/api'),
        text(', '),
        code('*.git'),
        text(', '),
        code('/-/health'),
        text('), the registry is not routed, git over HTTPS is disabled ("Only SSH"), and the certificate is a wildcard '),
        code('*.int.example.com'),
        text(' via DNS-01.')
      ),
      { type: 'heading', attrs: { level: 3 }, content: [text('Acceptance criteria')] },
      {
        type: 'taskList',
        attrs: { localId: '' },
        content: [
          task('TODO', text('Without a valid login, no GitLab path answers, including '), code('/api'), text(', '), code('*.git'), text(' and '), code('/-/health'), text('.')),
          task('TODO', text('The certificate for '), code('*.int.example.com'), text(' renews by itself.')),
          task('DONE', text('Clones work over SSH only.'))
        ]
      },
      { type: 'heading', attrs: { level: 3 }, content: [text('Paths')] },
      {
        type: 'table',
        attrs: { isNumberColumnEnabled: false, layout: 'default' },
        content: [
          { type: 'tableRow', content: [cell('tableHeader', text('Path')), cell('tableHeader', text('Without login'))] },
          { type: 'tableRow', content: [cell('tableCell', code('/api/*')), cell('tableCell', text('401'))] },
          { type: 'tableRow', content: [cell('tableCell', code('*.git')), cell('tableCell', text('403, SSH only'))] },
          { type: 'tableRow', content: [cell('tableCell', code('/-/health')), cell('tableCell', text('401'))] }
        ]
      },
      { type: 'codeBlock', attrs: { language: 'bash' }, content: [text('curl -sI https://git.int.example.com/group/repo.git/info/refs\n# HTTP/2 403')] },
      { type: 'mediaSingle', attrs: { layout: 'center' }, content: [{ type: 'media', attrs: { type: 'file', id: 'demo-media-9004', collection: 'jira-demo', alt: 'download.png' } }] },
      para(
        text('Background: '),
        text('API rate limits', { type: 'link', attrs: { href: `${site}/wiki/spaces/ENG/pages/1001/API+rate+limits` } }),
        text('; the token work is in '),
        { type: 'inlineCard', attrs: { url: `${site}/browse/${P}-101` } },
        text('. Status: '),
        { type: 'status', attrs: { text: 'Waiting for ops', color: 'yellow' } }
      )
    ]
  }
}

/**
 * The same description as Jira's renderedFields would give it, reconstructed by hand (not copied from Jira): its
 * wiki renderer reads the `*` of `*.git` as the start of bold and the one of `*.int.example.com` as its end.
 */
function gitlabRendered(P: string, site: string): string {
  return (
    `<p><b>Proposal:</b> every GitLab path needs a login (no exceptions for <tt>/api</tt>, <tt><b>.git</tt>, <tt>/-/health</tt>), the registry is not routed, git over HTTPS is disabled (&quot;Only SSH&quot;), and the certificate is a wildcard <tt></b>.int.example.com</tt> via DNS-01.</p>` +
    `<h3><a name="Acceptancecriteria"></a>Acceptance criteria</h3><ul><li>Without a valid login, no GitLab path answers, including <tt>/api</tt>, <tt><b>.git</tt> and <tt>/-/health</tt>.</li><li>The certificate for <tt></b>.int.example.com</tt> renews by itself.</li><li>Clones work over SSH only.</li></ul>` +
    `<h3><a name="Paths"></a>Paths</h3><div class="table-wrap"><table class="confluenceTable"><tbody><tr><th class="confluenceTh">Path</th><th class="confluenceTh">Without login</th></tr><tr><td class="confluenceTd"><tt>/api/</tt><b><tt></tt></b></td><td class="confluenceTd">401</td></tr><tr><td class="confluenceTd"><tt>.git</tt></td><td class="confluenceTd">403, SSH only</td></tr><tr><td class="confluenceTd"><tt>/-/health</tt></td><td class="confluenceTd">401</td></tr></tbody></table></div>` +
    `<div class="code panel"><div class="codeContent panelContent"><pre class="code-bash">curl -sI https://git.int.example.com/group/repo.git/info/refs\n# HTTP/2 403</pre></div></div>` +
    `<p><span class="image-wrap"><img src="${site}${ART_PATH}9004" alt="download.png"></span></p>` +
    `<p>Background: <a href="${site}/wiki/spaces/ENG/pages/1001/API+rate+limits">API rate limits</a>; the token work is in <a href="${site}/browse/${P}-101">${site}/browse/${P}-101</a>. Status: <span class="aui-lozenge">WAITING FOR OPS</span></p>`
  )
}

const commentAdf: Adf = {
  type: 'doc',
  version: 1,
  content: [para(text('Checked on staging: '), code('*.git'), text(' answers 403 now, '), code('*.int.example.com'), text(' still has the old certificate.'))]
}
const commentRendered = '<p>Checked on staging: <tt><b>.git</tt> answers 403 now, <tt></b>.int.example.com</tt> still has the old certificate.</p>'

export interface DemoOptions {
  id: string
  prefix: string
  name: string
  boardName: string
  site: string
  capabilities: TrackerCapabilities
}

/** The main demo board: what LARP_DEMO=1 has always shown. */
export const DEMO_MAIN: DemoOptions = {
  id: 'demo',
  prefix: 'ACME',
  name: 'Jira',
  boardName: 'ACME board',
  site: DEMO_SITE,
  capabilities: { confluence: true, attachments: true }
}
/** The second board of LARP_DEMO=2. */
export const DEMO_SIDE: DemoOptions = {
  id: 'side',
  prefix: 'SIDE',
  name: 'Side project',
  boardName: 'Side project',
  site: 'https://side.example',
  capabilities: { confluence: false, attachments: true }
}

/** A tracker held in memory: same behaviour as Jira for the board, nothing leaves the machine. */
export class DemoTracker implements Tracker {
  readonly kind = 'demo'
  readonly id: string
  readonly name: string
  readonly site: string
  readonly prefixes: string[]
  readonly issueUrl: string
  readonly capabilities: TrackerCapabilities
  private boardName: string
  private d: ReturnType<typeof demoData>
  private issues: Issue[]
  private subtasks: Issue[]

  constructor(o: DemoOptions) {
    this.id = o.id
    this.name = o.name
    this.site = o.site
    this.prefixes = [o.prefix]
    this.issueUrl = `${o.site}/browse/{key}`
    this.capabilities = o.capabilities
    this.boardName = o.boardName
    this.d = demoData(o.prefix, o.site)
    // The side board is smaller: a handful of cards without epics.
    const side = o.prefix !== DEMO_MAIN.prefix
    this.issues = side ? this.d.issues.filter((i) => ['3', '4', '1'].includes(i.statusId)).slice(0, 4) : this.d.issues
    this.subtasks = side ? [] : this.d.subtasks
    // LARP_DEMO_CARDS=150 fills the main board up to that many cards, to profile a full board.
    const fill = side ? 0 : Number(appEnv('DEMO_CARDS') ?? 0) - this.issues.length
    for (let n = 0; n < fill; n++)
      this.issues.push(this.d.mk(300 + n, `Filler card ${n + 1} with a summary long enough to wrap onto a second line`, String((n % 6) + 1), { points: n % 5 || null, labels: n % 3 ? [] : ['filler'] }))
  }

  /** The cover of the picture ticket as a data: URI, under the URL its `cover` names. */
  private icons(list: Issue[]): Record<string, string> {
    const out: Record<string, string> = {}
    for (const i of list)
      if (i.cover) {
        const bytes = art(i.cover.slice(i.cover.lastIndexOf('/') + 1))
        if (bytes) out[i.cover] = `data:image/png;base64,${bytes.toString('base64')}`
      }
    return out
  }
  async attachments(key: string): Promise<Attachment[]> {
    if (!key.startsWith(`${this.prefixes[0]}-`)) return []
    return artOf(key).map((a) => {
      const bytes = art(a.id)!
      const png = a.type === 'image/png'
      return {
        id: a.id,
        name: a.name,
        size: bytes.length,
        type: a.type,
        image: png,
        width: png ? bytes.readUInt32BE(16) : null,
        height: png ? bytes.readUInt32BE(20) : null,
        cover: a.cover ?? false
      }
    })
  }
  async attachment(key: string, id: string): Promise<{ data: Uint8Array; type: string } | null> {
    const a = key.startsWith(`${this.prefixes[0]}-`) ? artOf(key).find((x) => x.id === id) : undefined
    return a ? { data: art(id)!, type: a.type } : null
  }

  async snapshot(): Promise<BoardData> {
    return {
      site: this.site,
      boardName: this.boardName,
      columns,
      sprint: { id: 7, name: 'Sprint 7', startDate: hours(24 * 9), endDate: new Date(Date.now() + 5 * 86_400_000).toISOString(), goal: 'API v2 beta' },
      issues: this.issues,
      subtasks: this.subtasks,
      icons: this.icons(this.issues),
      fetchedAt: new Date().toISOString()
    }
  }
  async activity(): Promise<Activity[]> {
    return []
  }
  async comments(key: string): Promise<Comment[]> {
    return this.d.comments[key] ?? []
  }
  async addComment(key: string, text: string): Promise<Comment> {
    const c: Comment = { id: String(Date.now()), author: 'Alex Morgan', mine: true, avatar: null, created: new Date().toISOString(), html: `<p>${text}</p>` }
    this.d.comments[key] = [...(this.d.comments[key] ?? []), c]
    return c
  }
  async createSubtask(parentKey: string, summary: string): Promise<Issue> {
    const parent = this.issues.find((i) => i.key === parentKey)!
    const t = this.d.sub(200 + this.subtasks.length, parent, summary, '1')
    this.subtasks = [...this.subtasks, t]
    return t
  }
  async issue(key: string): Promise<{ issue: Issue; icons: Record<string, string> }> {
    const i = [...this.issues, ...this.subtasks].find((x) => x.key === key)
    if (i) return { issue: i, icons: this.icons([i]) }
    const epic = Object.values(this.d.epics).find((e) => e.key === key)
    if (epic) return { issue: this.d.mk(Number(key.split('-')[1]), epic.summary, '4', { type: 'Epic', mine: false, assignee: 'Sam Rivera' }), icons: {} }
    throw new Error(`${key} does not exist in the demo`)
  }
  async confluence(url: string): Promise<ConfluencePage> {
    return {
      id: '1001',
      title: 'API rate limits',
      space: { key: 'ENG', name: 'Engineering' },
      updated: hours(30),
      author: { name: 'Sam Rivera', avatar: null },
      url,
      html: `<h2 id="why">Why</h2><p>One customer can slow the API down for everybody. Budgets per token keep it fair and predictable.</p>
<h2 id="budgets">Budgets</h2><table><tr><th>Plan</th><th>Requests / minute</th><th>Burst</th></tr><tr><td>Free</td><td>60</td><td>20</td></tr><tr><td>Team</td><td>600</td><td>200</td></tr><tr><td>Enterprise</td><td>6000</td><td>2000</td></tr></table>
<h2 id="behaviour">Behaviour</h2><ul><li>Over budget: <code>429</code> with <code>Retry-After</code>.</li><li>Budgets refill continuously (token bucket).</li><li>Internal tokens are exempt.</li></ul>
<h2 id="tickets">Tickets</h2><p>Implementation in <a href="${this.site}/browse/${this.prefixes[0]}-101">${this.prefixes[0]}-101</a>.</p>`
    }
  }
  async assignable(_key: string, query: string): Promise<Person[]> {
    const people: Person[] = [
      { accountId: 'alex', name: 'Alex Morgan', avatar: null, me: true },
      { accountId: 'sam', name: 'Sam Rivera', avatar: null, me: false },
      { accountId: 'kim', name: 'Kim Lee', avatar: null, me: false }
    ]
    return people.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()))
  }
  async assign(key: string, accountId: string | null): Promise<Issue> {
    const who = accountId === 'me' || accountId === 'alex' ? 'Alex Morgan' : accountId === 'sam' ? 'Sam Rivera' : accountId === 'kim' ? 'Kim Lee' : null
    return this.swap(key, (i) => ({ ...i, assignee: who, mine: who === 'Alex Morgan' }))
  }
  async transition(key: string, statusId: string): Promise<Issue> {
    return this.swap(key, (i) => ({ ...i, statusId, statusName: statusName[statusId], statusCategory: cat[statusId] }))
  }
  private swap(key: string, f: (i: Issue) => Issue): Issue {
    const swap = (i: Issue): Issue => (i.key === key ? f(i) : i)
    this.issues = this.issues.map(swap)
    this.subtasks = this.subtasks.map(swap)
    return [...this.issues, ...this.subtasks].find((i) => i.key === key)!
  }
}
