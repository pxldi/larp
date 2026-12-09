// Jira descriptions and comments from ADF: inline code keeps its asterisks, every supported node renders,
// text and attributes are escaped, files map onto the attachments of Jira's rendered HTML, and anything the
// converter cannot place falls back to that rendered HTML.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { adfToHtml, bodyHtml, mediaSlots, safeUrl } from '../src/main/jira/adf-html.mts'
import { toAdf } from '../src/main/jira/adf.ts'

const SITE = 'https://acme.atlassian.net'
type N = Record<string, unknown>
const doc = (...content: N[]): N => ({ type: 'doc', version: 1, content })
const p = (...content: N[]): N => ({ type: 'paragraph', content })
const t = (text: string, ...marks: (string | N)[]): N => ({
  type: 'text',
  text,
  ...(marks.length ? { marks: marks.map((m) => (typeof m === 'string' ? { type: m } : m)) } : {})
})
const html = (...content: N[]): string | null => adfToHtml(doc(...content), { site: SITE, strict: true })

// The description that showed the bug, with the names made generic: inline code with asterisks, bold labels,
// a heading, a task list and a link.
const PROPOSAL = doc(
  { type: 'heading', attrs: { level: 2 }, content: [t('GitLab behind the login')] },
  p(
    t('Proposal:', 'strong'),
    t(' every path needs a login (no exceptions for '),
    t('/api', 'code'),
    t(', '),
    t('*.git', 'code'),
    t(', '),
    t('/-/health', 'code'),
    t('), the registry is not routed, git over HTTPS is disabled ("Only SSH"), and the certificate is a wildcard '),
    t('*.int.example.com', 'code'),
    t(' via DNS-01.')
  ),
  p(t('Acceptance criteria:', 'strong')),
  {
    type: 'taskList',
    attrs: { localId: 'a' },
    content: [
      {
        type: 'taskItem',
        attrs: { localId: 'b', state: 'TODO' },
        content: [
          t('Without a valid login, no GitLab path answers, including '),
          t('/api', 'code'),
          t(', '),
          t('*.git', 'code'),
          t(' and '),
          t('/-/health', 'code'),
          t('.')
        ]
      },
      { type: 'taskItem', attrs: { localId: 'c', state: 'DONE' }, content: [t('Alice and Bob agreed on SSH only.')] }
    ]
  },
  p(t('Out of scope:', 'strong')),
  {
    type: 'bulletList',
    content: [
      { type: 'listItem', content: [p(t('Mirrors of '), t('*.git', 'code'), t(' repos'))] },
      { type: 'listItem', content: [p(t('The '), t('**', 'code'), t(' glob in CI paths'))] }
    ]
  },
  p(t('Follow-up in '), t('PROJ-319', { type: 'link', attrs: { href: `${SITE}/browse/PROJ-319` } }), t('.'))
)

test('inline code keeps its asterisks and nothing between two of them turns bold', () => {
  const out = adfToHtml(PROPOSAL, { site: SITE, strict: true })!
  assert.match(out, /<code>\*\.git<\/code>/)
  assert.match(out, /<code>\*\.int\.example\.com<\/code>/)
  assert.equal(out.match(/<strong>/g)?.length, 3, 'only the three labels are bold')
  assert.match(out, /<ul><li><p>Mirrors of <code>\*\.git<\/code> repos<\/p><\/li><li><p>The <code>\*\*<\/code> glob/)
  assert.match(out, /<p><strong>Proposal:<\/strong> every path/)
  assert.match(out, /disabled \(&quot;Only SSH&quot;\)/)
  assert.match(out, /<h2>GitLab behind the login<\/h2>/)
  assert.match(out, /<ul data-tasks><li data-task="todo">Without a valid login.*<code>\*\.git<\/code> and <code>\/-\/health<\/code>\.<\/li><li data-task="done">Alice and Bob/)
  assert.match(out, /<a href="https:\/\/acme\.atlassian\.net\/browse\/PROJ-319">PROJ-319<\/a>/)
})

test('a comment typed in wusel with `*.git` comes back as code', () => {
  const adf = toAdf('Check `*.git` and `*.example.com` first, **then** PROJ-319', SITE)
  const out = adfToHtml(adf, { site: SITE, strict: true })!
  assert.equal(
    out,
    `<p>Check <code>*.git</code> and <code>*.example.com</code> first, <strong>then</strong> <a href="${SITE}/browse/PROJ-319">PROJ-319</a></p>`
  )
})

test('marks: bold, italic, strike, underline, sub and sup, code, link around code', () => {
  assert.equal(html(p(t('b', 'strong'), t('i', 'em'), t('s', 'strike'), t('u', 'underline'))), '<p><strong>b</strong><em>i</em><s>s</s><u>u</u></p>')
  assert.equal(
    html(p(t('2', { type: 'subsup', attrs: { type: 'sub' } }), t('n', { type: 'subsup', attrs: { type: 'sup' } }))),
    '<p><sub>2</sub><sup>n</sup></p>'
  )
  assert.equal(
    html(p(t('x', 'code', { type: 'link', attrs: { href: 'https://example.com/a?b=1&c=2' } }))),
    '<p><a href="https://example.com/a?b=1&amp;c=2"><code>x</code></a></p>'
  )
  // Colours and unknown marks keep the text and drop the look.
  assert.equal(html(p(t('red', { type: 'textColor', attrs: { color: '#ff0000' } }), t('?', 'sparkle'))), '<p>red?</p>')
})

test('headings, hard breaks, lists, ordered lists with a start, blockquotes, rules', () => {
  assert.equal(html({ type: 'heading', attrs: { level: 4 }, content: [t('H')] }), '<h4>H</h4>')
  assert.equal(html({ type: 'heading', attrs: { level: 9 }, content: [t('H')] }), '<h2>H</h2>')
  assert.equal(html(p(t('a'), { type: 'hardBreak' }, t('b'))), '<p>a<br>b</p>')
  const li = (s: string): N => ({ type: 'listItem', content: [p(t(s))] })
  assert.equal(html({ type: 'bulletList', content: [li('a'), li('b')] }), '<ul><li><p>a</p></li><li><p>b</p></li></ul>')
  assert.equal(html({ type: 'orderedList', attrs: { order: 3 }, content: [li('c')] }), '<ol start="3"><li><p>c</p></li></ol>')
  assert.equal(html({ type: 'orderedList', attrs: { order: '"><script>' }, content: [li('c')] }), '<ol><li><p>c</p></li></ol>')
  assert.equal(html({ type: 'blockquote', content: [p(t('q'))] }), '<blockquote><p>q</p></blockquote>')
  assert.equal(html({ type: 'rule' }), '<hr>')
})

test('nested task lists and decisions sit inside an item', () => {
  const item = (s: string, state = 'TODO'): N => ({ type: 'taskItem', attrs: { state }, content: [t(s)] })
  assert.equal(
    html({ type: 'taskList', content: [item('a', 'DONE'), { type: 'taskList', content: [item('a.1')] }] }),
    '<ul data-tasks><li data-task="done">a</li><li data-nest><ul data-tasks><li data-task="todo">a.1</li></ul></li></ul>'
  )
  assert.equal(
    html({ type: 'decisionList', content: [{ type: 'decisionItem', attrs: { state: 'DECIDED' }, content: [t('SSH only')] }] }),
    '<ul data-decisions><li data-decision>SSH only</li></ul>'
  )
})

test('code blocks keep their text as is and name a plain language', () => {
  assert.equal(
    html({ type: 'codeBlock', attrs: { language: 'bash' }, content: [t('grep "*.git" <a> && echo **ok**')] }),
    '<pre data-language="bash"><code>grep &quot;*.git&quot; &lt;a&gt; &amp;&amp; echo **ok**</code></pre>'
  )
  assert.equal(html({ type: 'codeBlock', attrs: { language: 'x" onclick="y' }, content: [t('z')] }), '<pre><code>z</code></pre>')
})

test('tables with headers and spans', () => {
  const cell = (type: string, s: string, attrs: N = {}): N => ({ type, attrs, content: [p(t(s))] })
  assert.equal(
    html({
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('tableHeader', 'Plan'), cell('tableHeader', 'Limit')] },
        { type: 'tableRow', content: [cell('tableCell', 'Free', { colspan: 2, rowspan: 1 }), cell('tableCell', 'x', { colspan: 'evil' })] }
      ]
    }),
    '<table><tbody><tr><th><p>Plan</p></th><th><p>Limit</p></th></tr><tr><td colspan="2"><p>Free</p></td><td><p>x</p></td></tr></tbody></table>'
  )
})

test('panels, mentions, emoji, status lozenges, dates, expands, layouts', () => {
  assert.equal(html({ type: 'panel', attrs: { panelType: 'warning' }, content: [p(t('w'))] }), '<div data-panel="warning"><p>w</p></div>')
  assert.equal(html({ type: 'panel', attrs: { panelType: '"><b>' }, content: [p(t('w'))] }), '<div data-panel="info"><p>w</p></div>')
  assert.equal(html(p({ type: 'mention', attrs: { id: '1', text: '@Alice' } }, t(' and '), { type: 'mention', attrs: { id: '2', text: 'Bob' } })), '<p><span data-mention>@Alice</span> and <span data-mention>@Bob</span></p>')
  assert.equal(html(p({ type: 'emoji', attrs: { shortName: ':smile:', id: '1f604', text: '😄' } })), '<p>😄</p>')
  assert.equal(html(p({ type: 'emoji', attrs: { shortName: ':thumbsup:', id: '1f44d' } })), '<p>👍</p>')
  assert.equal(html(p({ type: 'emoji', attrs: { shortName: ':custom:', id: 'abc-not-hex-zz' } })), '<p>:custom:</p>')
  assert.equal(html(p({ type: 'status', attrs: { text: 'IN <REVIEW>', color: 'green' } })), '<p><span data-status="green">IN &lt;REVIEW&gt;</span></p>')
  assert.equal(html(p({ type: 'status', attrs: { text: 'X', color: 'url(x)' } })), '<p><span data-status="neutral">X</span></p>')
  assert.equal(html(p({ type: 'date', attrs: { timestamp: '1767225600000' } })), '<p><time>2026-01-01</time></p>')
  assert.equal(html({ type: 'expand', attrs: { title: 'Logs <b>' }, content: [p(t('x'))] }), '<details data-expand><summary>Logs &lt;b&gt;</summary><p>x</p></details>')
  assert.equal(
    html({ type: 'layoutSection', content: [{ type: 'layoutColumn', attrs: { width: 50 }, content: [p(t('l'))] }, { type: 'layoutColumn', content: [p(t('r'))] }] }),
    '<div data-layout><div><p>l</p></div><div><p>r</p></div></div>'
  )
})

test('inline files, nested expands and placeholders', () => {
  const inlineFile = { type: 'mediaInline', attrs: { type: 'file', id: 'u1', collection: 'jira-1', alt: 'notes.pdf' } }
  const rendered = `<p>See <a href="/secure/attachment/10012/10012_notes.pdf">notes.pdf</a></p>`
  assert.equal(bodyHtml(doc(p(t('See '), inlineFile)), rendered, SITE), `<p>See <a href="${SITE}/rest/api/3/attachment/content/10012">notes.pdf</a></p>`)
  assert.equal(
    html({ type: 'expand', attrs: { title: 'Outer' }, content: [{ type: 'nestedExpand', attrs: { title: '' }, content: [p(t('in'))] }] }),
    '<details data-expand><summary>Outer</summary><details data-expand><summary>Details</summary><p>in</p></details></details>'
  )
  assert.equal(html(p(t('a')), p({ type: 'placeholder', attrs: { text: 'Type here' } })), '<p>a</p>')
})

test('smart links become links; a ticket of the site shows its key', () => {
  assert.equal(html(p({ type: 'inlineCard', attrs: { url: `${SITE}/browse/PROJ-319` } })), `<p><a href="${SITE}/browse/PROJ-319">PROJ-319</a></p>`)
  const wiki = `${SITE}/wiki/spaces/ENG/pages/1001/Limits`
  assert.equal(html({ type: 'blockCard', attrs: { url: wiki } }), `<p><a href="${wiki}">${wiki}</a></p>`)
  assert.equal(html({ type: 'embedCard', attrs: { url: 'https://example.com/x', layout: 'center' } }), '<p><a href="https://example.com/x">https://example.com/x</a></p>')
})

test('only http(s) and mailto URLs pass; site paths become absolute', () => {
  assert.equal(safeUrl('javascript:alert(1)', SITE), null)
  assert.equal(safeUrl(' data:text/html,x', SITE), null)
  assert.equal(safeUrl('//evil.example/x', SITE), null)
  assert.equal(safeUrl('/browse/PROJ-1', SITE), `${SITE}/browse/PROJ-1`)
  assert.equal(safeUrl('mailto:bob@example.com', SITE), 'mailto:bob@example.com')
  assert.equal(html(p(t('x', { type: 'link', attrs: { href: 'javascript:alert(1)' } }))), '<p>x</p>')
  assert.equal(html(p({ type: 'inlineCard', attrs: { url: 'javascript:alert(1)' } })), '<p>javascript:alert(1)</p>')
})

test('text is escaped everywhere', () => {
  assert.equal(html(p(t('<img src=x onerror=alert(1)> & "q"'))), '<p>&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;</p>')
  assert.equal(html(p({ type: 'mention', attrs: { text: '@<b>Eve</b>' } })), '<p><span data-mention>@&lt;b&gt;Eve&lt;/b&gt;</span></p>')
})

test('an empty document or a missing one gives no HTML', () => {
  assert.equal(adfToHtml(doc(), { site: SITE }), null)
  assert.equal(adfToHtml(doc(p()), { site: SITE }), null)
  assert.equal(adfToHtml(null, { site: SITE }), null)
  assert.equal(adfToHtml('plain v2 text', { site: SITE }), null)
})

// Jira's rendered HTML for pictures and files, in the shapes wusel has met: a bare image, a thumbnail inside a
// link to its file, a link to a file, an emoticon and a picture from elsewhere.
const RENDERED =
  `<p><span class="image-wrap"><img src="/rest/api/3/attachment/content/10010" alt="image.png" /></span></p>` +
  `<p><img src="/images/icons/emoticons/smile.png" class="emoticon" alt="(smile)"> <img src="https://cdn.example.com/x.png"></p>` +
  `<p><a href="${SITE}/secure/attachment/10011/10011_image.png" title="image.png"><img src="${SITE}/secure/thumbnail/10011/image.png?default=false" alt="image.png"></a></p>` +
  `<p><span class="nobr"><a href="/secure/attachment/10012/10012_notes.pdf" data-attachment-name="notes.pdf">notes.pdf<sup><img class="rendericon" src="/images/icons/link_attachment_7.gif"></sup></a></span></p>`

test('attachments in rendered HTML in order, a linked thumbnail once', () => {
  assert.deepEqual(mediaSlots(RENDERED, SITE), [
    { id: '10010', image: true, name: 'image.png' },
    { id: '10011', image: true, name: 'image.png' },
    { id: '10012', image: false, name: 'notes.pdf' }
  ])
  assert.deepEqual(mediaSlots(null, SITE), [])
})

const file = (alt: string): N => ({ type: 'media', attrs: { type: 'file', id: 'uuid-' + alt, collection: 'jira-1', alt } })
const MEDIA_DOC = doc(
  p(t('Before '), t('*.git', 'code')),
  { type: 'mediaSingle', attrs: { layout: 'center' }, content: [file('image.png'), { type: 'caption', content: [t('The board')] }] },
  { type: 'mediaGroup', content: [{ type: 'media', attrs: { type: 'file', id: 'uuid-2', collection: 'jira-1' } }, file('notes.pdf')] },
  { type: 'mediaSingle', content: [{ type: 'media', attrs: { type: 'external', url: 'https://example.com/pic.png', alt: 'ext' } }] }
)

test('file media take the attachment ids of the rendered HTML in order; external pictures keep their URL', () => {
  const out = bodyHtml(MEDIA_DOC, RENDERED, SITE)!
  assert.equal(
    out,
    '<p>Before <code>*.git</code></p>' +
      `<p data-media><img src="${SITE}/rest/api/3/attachment/content/10010" alt="image.png"><br><span data-caption>The board</span></p>` +
      `<p data-media><img src="${SITE}/rest/api/3/attachment/content/10011" alt="image.png"> <a href="${SITE}/rest/api/3/attachment/content/10012">notes.pdf</a></p>` +
      '<p data-media><img src="https://example.com/pic.png" alt="ext"></p>'
  )
})

test('rendered HTML is shown when the files do not line up or a node is unknown', () => {
  const two = RENDERED.replace(/<p><span class="nobr">.*$/, '')
  assert.equal(bodyHtml(MEDIA_DOC, two, SITE), two)
  const ext = doc(p(t('x')), { type: 'extension', attrs: { extensionKey: 'jira-macro' } })
  assert.equal(bodyHtml(ext, '<p>macro</p>', SITE), '<p>macro</p>')
  assert.equal(bodyHtml('v2 wiki text', '<p>wiki</p>', SITE), '<p>wiki</p>')
  assert.equal(bodyHtml(undefined, undefined, SITE), null)
})

test('without rendered HTML: unknown nodes keep their text and files become placeholders', () => {
  const out = bodyHtml(doc({ type: 'bodiedExtension', content: [p(t('inside'))] }, { type: 'mediaSingle', content: [file('a.png')] }), null, SITE)
  assert.equal(out, '<p>inside</p><p data-media><span class="img-ph">a.png</span></p>')
})

test('the bug case through bodyHtml: ADF wins over the rendered HTML', () => {
  const buggy = '<p><tt>/api</tt>, <tt><b>.git</tt>, ... <tt></b>.int.example.com</tt></p>'
  const out = bodyHtml(PROPOSAL, buggy, SITE)!
  assert.match(out, /<code>\*\.git<\/code>/)
  assert.doesNotMatch(out, /<b>/)
})

test('very deep nesting does not overflow', () => {
  let n: N = p(t('deep'))
  for (let i = 0; i < 5000; i++) n = { type: 'blockquote', content: [n] }
  assert.equal(bodyHtml(doc(n), '<p>deep</p>', SITE), '<p>deep</p>')
  assert.doesNotThrow(() => adfToHtml(doc(n), { site: SITE }))
})
