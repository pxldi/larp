// Tool calls in plain words: the rows' phrases, the summary's, and the fallback for names the table lacks.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toolPhrase, toolPhraseInline, toolWords, words } from '../shared/tool-phrases.mts'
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
