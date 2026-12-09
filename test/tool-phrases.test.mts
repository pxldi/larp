// Tool calls in plain words: the rows' phrases, the summary's, and the fallback for names the table lacks.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activity, toolPhrase, toolPhraseInline, toolWords, words } from '../shared/tool-phrases.mts'
import { summarize, summaryText, type CallData } from '../shared/chat.mts'

test('known tools read as past-tense phrases', () => {
  assert.equal(toolPhrase('AskUserQuestion'), 'Asked you a question')
  assert.equal(toolPhrase('ExitPlanMode'), 'Proposed a plan')
  assert.equal(toolPhrase('TodoWrite'), 'Updated the task list')
  assert.equal(toolPhrase('TaskCreate'), 'Updated the task list')
  assert.equal(toolPhrase('WebFetch'), 'Read a web page')
  assert.equal(toolPhrase('WebSearch'), 'Searched the web')
  assert.equal(toolPhrase('Agent'), 'Started a subagent')
  assert.equal(toolPhrase('Task'), 'Started a subagent')
  assert.equal(toolPhrase('Skill', { skill: 'handoff' }), 'Used the handoff skill')
  assert.equal(toolPhrase('Bash'), 'Ran')
})

test('MCP tools name their server, then the tool in words', () => {
  assert.equal(toolPhrase('mcp__claude_ai_Atlassian_MCP__getJiraIssue'), 'Atlassian: get jira issue')
  assert.equal(toolPhrase('mcp__plugin_cloudflare_cloudflare__docs'), 'cloudflare: docs')
  assert.equal(toolPhrase('mcp__schnipsel__create_card'), 'schnipsel: create card')
  assert.equal(toolPhrase('mcp__1a59c906-04da-521d-bda7-7f71b9f9e01c__batch'), 'MCP: batch')
  // Antigravity's call_mcp_tool, with the server's prefix on the tool's name.
  assert.equal(toolPhrase('call_mcp_tool', { ServerName: 'spike', ToolName: 'spike_whoami' }), 'spike: whoami')
})

test("Antigravity's own names, and the fallback for any other", () => {
  assert.equal(toolPhrase('update_steps'), 'Updated the task list')
  assert.equal(toolPhrase('send_message'), 'Sent a message')
  assert.equal(toolPhrase('view_code_item'), 'View code item')
  assert.equal(toolPhrase('NewShinyTool'), 'New shiny tool')
  assert.equal(words('parseHTMLDocument'), 'parse html document')
})

test('inside a sentence the phrase is lower-case, an MCP server keeps its name', () => {
  assert.equal(toolPhraseInline('AskUserQuestion'), 'asked you a question')
  assert.equal(toolPhraseInline('mcp__claude_ai_Atlassian_MCP__getJiraIssue'), 'Atlassian: get jira issue')
  assert.equal(toolWords('mcp__schnipsel__create_card'), 'schnipsel: create card')
  assert.equal(toolWords('EnterPlanMode'), 'enter plan mode')
})

const call = (tool: string, args: Record<string, unknown> = {}): CallData => ({ id: tool, name: tool, tool, summary: '', args })

test('the summary line uses the same phrases for tools it has no kind for', () => {
  const s = summarize([call('Bash'), call('ExitPlanMode'), call('mcp__schnipsel__create_card'), call('mcp__schnipsel__create_card')])
  assert.equal(summaryText(s), 'Ran 1 command, proposed a plan, schnipsel: create card twice')
})

test('the summary line and the rows say the same for a web page', () => {
  assert.equal(summaryText(summarize([call('WebFetch')])), 'Read a web page')
  assert.equal(summaryText(summarize([call('WebFetch'), call('WebFetch')])), 'Read 2 web pages')
})

test('a call still running reads in the present tense', () => {
  assert.equal(toolPhrase('Bash', {}, true), 'Running')
  assert.equal(toolPhrase('Read', {}, true), 'Reading')
  assert.equal(toolPhrase('Bash'), 'Ran')
  assert.equal(toolPhrase('AskUserQuestion', {}, true), 'Asked you a question')
})

test("a subagent card's activity line reads like the chat, not like the raw call", () => {
  // No description: the command without the cd in front.
  assert.equal(activity('Bash', { command: 'cd /work/projects/app ; sed -n 1,118p src/stock.ts' }, true), 'Running sed -n 1,118p src/stock.ts')
  assert.equal(activity('Bash', { command: 'cd /work/app && npm test' }), 'Ran npm test')
  assert.equal(activity('Bash', { command: 'npm run build', description: 'Running the build' }, true), 'Running the build')
  assert.equal(activity('Bash', {}, true), 'Running a command')
  assert.equal(activity('Read', { file_path: '/work/app/src/stock.ts' }, true), 'Reading stock.ts')
  assert.equal(activity('Edit', { file_path: '/work/app/src/stock.ts' }), 'Edited stock.ts')
  assert.equal(activity('Grep', { pattern: 'vitest' }, true), 'Searching for vitest')
  assert.equal(activity('Glob', { pattern: '**/*.test.ts' }), 'Looked for files **/*.test.ts')
  assert.equal(activity('WebFetch', { url: 'https://example.com/docs/a' }, true), 'Reading example.com')
  assert.equal(activity('WebSearch', { query: 'vitest coverage' }), 'Searched the web for vitest coverage')
  assert.equal(activity('Agent', { description: 'Check the build' }, true), 'Running a subagent: Check the build')
  assert.equal(activity('Skill', { skill: 'handoff' }, true), 'Using the handoff skill')
  assert.equal(activity('mcp__schnipsel__create_card', { title: 'x' }), 'schnipsel: create card')
  assert.ok(activity('Bash', { command: 'x'.repeat(300) }, true).length <= 90)
})
