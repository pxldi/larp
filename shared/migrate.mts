// wusel was called agentdash until 08.12.2026: its state (~/.local/state/agentdash), config and the app's own
// data (~/.config/agentdash: config.json, Local Storage with layout and drafts) move over on the first start.
// Only what is not there yet moves, so it can run from the daemon and the app in any order.
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

function move(from: string, to: string): void {
  if (!existsSync(from)) return
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    const target = join(to, name)
    if (!existsSync(target)) renameSync(join(from, name), target)
  }
  try {
    rmdirSync(from)
  } catch {
    /* something stayed (already present in the new place): leave it */
  }
}

export function migrateFromAgentdash(): void {
  const state = process.env.XDG_STATE_HOME ?? join(homedir(), '.local/state')
  const config = process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config')
  try {
    move(join(state, 'agentdash'), join(state, 'wusel'))
    move(join(config, 'agentdash'), join(config, 'wusel'))
  } catch {
    /* best effort: a fresh start works too */
  }
}
