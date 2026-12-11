// The status hooks and the status line as one Node script, for Windows: Claude Code runs a hook's command there in
// Git Bash when it is installed and in PowerShell otherwise, and neither runs the POSIX one-liners in
// claude-cli.mts for sure. Each mode does what its one-liner does on Linux, with the payload on stdin.
// Only node: built-ins, so it starts fast; it runs twice per tool call.
import { spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

const stdin = (): string => readFileSync(0, 'utf8')
const read = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}
/** Temp file, then rename: LARP's watchers never see a half-written copy. */
const keepCopy = (file: string, text: string): void => {
  writeFileSync(`${file}.tmp`, text)
  renameSync(`${file}.tmp`, file)
}

export function run(mode: string, args: string[], input: string): string {
  switch (mode) {
    case 'keep': {
      const [keep, status, st] = args
      keepCopy(keep, input)
      writeFileSync(status, st)
      return ''
    }
    case 'call': {
      // A subagent's call ends an "attention" only; see callHookCommand.
      const [status] = args
      if (/"agent_id":"[^"]*","agent_type"/.test(input) && read(status) !== 'attention') return ''
      writeFileSync(status, 'working')
      return ''
    }
    case 'notify': {
      const [status] = args
      writeFileSync(status, /waiting for your input/i.test(input) ? 'waiting' : 'attention')
      return ''
    }
    case 'task': {
      const [tasks] = args
      appendFileSync(tasks, `${input.replace(/\n/g, '')}\n`)
      return ''
    }
    case 'line': {
      // The status line has no exec form, so its one argument is a file naming the copy and the user's own line.
      const cfg = JSON.parse(readFileSync(args[0], 'utf8')) as { line: string; own: string | null }
      keepCopy(cfg.line, input)
      if (!cfg.own) return ''
      const r = spawnSync(cfg.own, { shell: true, input, encoding: 'utf8', windowsHide: true, timeout: 5000 })
      return r.stdout ?? ''
    }
  }
  throw new Error(`status-hook: unknown mode ${mode}`)
}

if (import.meta.main) process.stdout.write(run(process.argv[2], process.argv.slice(3), stdin()))
