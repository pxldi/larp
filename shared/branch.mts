// Branch names for ticket work, as the team writes them: <type>/<key>-<short-description>.

/** feat/proj-123-fix-login-redirect from a key and a ticket title. */
export function branchName(key: string, title?: string | null): string {
  const slug = (title ?? '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .slice(0, 5)
    .join('-')
  return `feat/${key.toLowerCase()}${slug ? `-${slug}` : ''}`.slice(0, 72).replace(/-+$/, '')
}
