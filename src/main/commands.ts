// Slash commands a session in `dir` knows: skills and commands of the user and the repo, plus the built-ins
// people actually type. Read from disk, so the list is right without asking claude or agy.
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface Command {
  name: string
  description: string
  source: 'skill' | 'command' | 'built-in'
}

const BUILTIN: [string, string][] = [
  ['compact', 'Summarise the conversation to free context'],
  ['clear', 'Start over with an empty conversation'],
  ['context', 'Show what fills the context window'],
  ['model', 'Switch the model'],
  ['cost', 'Show token usage and cost'],
  ['status', 'Version, model, account, settings'],
  ['config', 'Open the settings'],
  ['memory', 'Edit CLAUDE.md memory files'],
  ['mcp', 'Manage MCP servers'],
  ['permissions', 'Allow or deny tools'],
  ['review', 'Review a pull request'],
  ['init', 'Write a CLAUDE.md for this repo'],
  ['remote-control', 'Reach this session from the Claude app']
]

function front(md: string): Record<string, string> {
  const m = md.match(/^---\n([\s\S]*?)\n---/)
  const out: Record<string, string> = {}
  let block: string | null = null
  for (const line of m?.[1].split('\n') ?? []) {
    // A folded or literal block ("description: >-" and indented lines under it) as one line.
    if (block && /^\s+\S/.test(line)) {
      out[block] = `${out[block]} ${line.trim()}`.trim()
      continue
    }
    block = null
    const kv = line.match(/^(\w[\w-]*):\s*(.*)$/)
    if (!kv) continue
    if (/^[>|][+-]?$/.test(kv[2].trim())) {
      block = kv[1]
      out[block] = ''
    } else out[kv[1]] = kv[2].replace(/^["']|["']$/g, '')
  }
  return out
}

async function skills(root: string): Promise<Command[]> {
  const names = await readdir(root).catch(() => [] as string[])
  const out = await Promise.all(
    names.map(async (n) => {
      const md = await readFile(join(root, n, 'SKILL.md'), 'utf8').catch(() => null)
      if (md == null) return null
      const f = front(md)
      return { name: f.name || n, description: f.description ?? '', source: 'skill' as const }
    })
  )
  return out.flatMap((c) => (c ? [c] : []))
}

async function commands(root: string): Promise<Command[]> {
  const names = await readdir(root).catch(() => [] as string[])
  const out = await Promise.all(
    names
      .filter((n) => n.endsWith('.md'))
      .map(async (n) => {
        const md = await readFile(join(root, n), 'utf8').catch(() => '')
        const f = front(md)
        const first = md.replace(/^---[\s\S]*?---/, '').trim().split('\n')[0] ?? ''
        return { name: n.replace(/\.md$/, ''), description: f.description ?? first.slice(0, 140), source: 'command' as const }
      })
  )
  return out
}

/**
 * agy 1.5's own commands, as its completion menu lists them, without the ones that make no sense from wusel's
 * composer: they end the process, switch or rewrite the conversation wusel follows (clear, resume, fork,
 * rewind), or need agy's own terminal (statusline, theme, voice, record, keybindings, logout).
 */
const AGY_BUILTIN: [string, string][] = [
  ['compact', 'Summarise the conversation to free context'],
  ['model', 'Set a model, or run a single prompt on another model'],
  ['effort', 'Set the reasoning effort'],
  ['plan', 'Plan carefully before executing a task'],
  ['goal', 'Run until the goal is completely finished'],
  ['btw', 'Ask a side question without interrupting the current task'],
  ['grill-me', 'Interview me to align on a plan'],
  ['learn', 'Capture reusable skills or rules from recent work'],
  ['schedule', 'Run an instruction on a schedule or as a one-time timer'],
  ['boost', 'Invoke the Boost multi-agent orchestrator'],
  ['browser', 'Invoke a browser agent for web tasks'],
  ['teamwork', 'Invoke a team of agents for a large project'],
  ['swarm', 'Several agents in parallel on one task (quota heavy)'],
  ['run-workflow', 'Write and run a workflow script that orchestrates agents'],
  ['codesearch', 'Search code in the workspace'],
  ['context', 'Show what fills the context window'],
  ['usage', 'Show model quota usage'],
  ['credits', 'Show remaining AI credits'],
  ['diff', 'Uncommitted changes and per-turn diffs'],
  ['artifact', 'View and review artifacts (plans, walkthroughs)'],
  ['tasks', 'View background tasks'],
  ['rename', 'Rename the conversation'],
  ['add-dir', 'Add a folder to the workspace'],
  ['agents', 'List custom agents'],
  ['skills', 'List skills'],
  ['mcp', 'Manage MCP servers'],
  ['permissions', 'Manage tool permissions'],
  ['config', 'Open the settings'],
  ['help', 'Commands and keybindings'],
  ['agy-customizations', 'Guide to Antigravity customizations'],
  ['antigravity-guide', 'Guide and reference for Antigravity']
]

function dedupe(all: Command[]): Command[] {
  const seen = new Set<string>()
  return all.filter((c) => !seen.has(c.name) && !!seen.add(c.name))
}

/** An agy session's commands: workspace and global skills (.agents/skills, ~/.gemini/config/skills) and agy's own. */
export async function listAgyCommands(dir: string): Promise<Command[]> {
  const all = (await Promise.all([skills(join(dir, '.agents/skills')), skills(join(homedir(), '.gemini/config/skills'))])).flat()
  return dedupe([...all, ...AGY_BUILTIN.map(([name, description]) => ({ name, description, source: 'built-in' as const }))])
}

export async function listCommands(dir: string): Promise<Command[]> {
  const home = join(homedir(), '.claude')
  const all = (
    await Promise.all([
      skills(join(dir, '.claude/skills')),
      commands(join(dir, '.claude/commands')),
      skills(join(home, 'skills')),
      commands(join(home, 'commands'))
    ])
  ).flat()
  const seen = new Set<string>()
  const out: Command[] = []
  for (const c of [...all, ...BUILTIN.map(([name, description]) => ({ name, description, source: 'built-in' as const }))])
    if (!seen.has(c.name)) {
      seen.add(c.name)
      out.push(c)
    }
  return out
}
