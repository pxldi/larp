// Has Claude Code renew an account's expired login: it asks for the plan usage, which needs a valid token and runs no
// model. Claude Code writes the new token to the account's config dir itself, as it does while a session runs.
import { mkdir } from 'node:fs/promises'
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { titleEnv } from './auto-title.mts'

const RENEW_MS = 30_000

/** `cwd`: an empty folder of LARP's own. `configDir`: null for ~/.claude. Failures are left to the caller's next look. */
export async function renewLogin(o: { claude: string; configDir: string | null; cwd: string }): Promise<void> {
  await mkdir(o.cwd, { recursive: true })
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), RENEW_MS)
  const silent = async function* (): AsyncGenerator<SDKUserMessage> {
    await new Promise((ok) => abort.signal.addEventListener('abort', ok, { once: true }))
  }
  const q = query({
    prompt: silent(),
    options: {
      abortController: abort,
      cwd: o.cwd,
      env: titleEnv(process.env, o.configDir),
      pathToClaudeCodeExecutable: o.claude,
      settingSources: [],
      persistSession: false,
      tools: []
    }
  })
  try {
    await Promise.race([
      q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(),
      new Promise((_, no) => abort.signal.addEventListener('abort', () => no(new Error('timed out')), { once: true }))
    ])
  } finally {
    clearTimeout(timer)
    q.close()
    abort.abort()
  }
}
