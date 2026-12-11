// The manager's system prompt, assembled in one place: LARP's fixed rules first, then the user's soul
// (shared/soul.mts). Every rule block the soul must not override goes into `rules` (the role prompt, and hard rules
// a level adds); nothing goes after the soul but its own closing line. No node: imports.
import { soulBlock } from './soul.mts'

export function managerPrompt(o: { rules: string[]; soul: string }): string {
  const fixed = o.rules.map((r) => r.trim()).filter(Boolean).join('\n\n')
  const soul = soulBlock(o.soul)
  return soul ? `${fixed}\n\n${soul}\n` : `${fixed}\n`
}
