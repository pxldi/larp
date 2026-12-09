// Settings → Forge: the GitLab connection (address and personal access token, tested before it is kept) and the
// pipeline dots. GitHub needs nothing here: wusel uses the gh CLI's own login.
import { KeyRound, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { GitlabInfo, GitlabTest } from '../../../../shared/forge.mts'
import { cn } from '@/lib/utils'
import { Badge, Btn, Command, ErrorText, errText, Field, Row } from '../setup/parts'
import { Group, Item, PrefSwitch } from './ui'

export function ForgeSettings() {
  const [info, setInfo] = useState<GitlabInfo | null>(null)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [test, setTest] = useState<GitlabTest | null>(null)
  const [busy, setBusy] = useState<'test' | 'save' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    void window.forge.gitlab().then((i) => {
      setInfo(i)
      setUrl(i.url ?? '')
    })
  }, [])
  const connected = !!info?.url && !!info.stored && !editing
  const run = async (what: 'test' | 'save' | 'remove'): Promise<void> => {
    setBusy(what)
    setError(null)
    try {
      if (what === 'test') setTest(await window.forge.testGitlab(url, token || null))
      else if (what === 'save') {
        const i = await window.forge.setGitlab(url, token)
        setInfo(i)
        setToken('')
        setEditing(false)
      } else {
        setInfo(await window.forge.removeGitlab())
        setTest(null)
        setToken('')
      }
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <>
      <Group title="GitHub" text="wusel asks the GitHub CLI, signed in as you. It never reads gh's token.">
        <Item label="gh auth login" text="Run it once in a terminal; GitHub Enterprise: add --hostname with your host.">
          <div className="w-[220px]">
            <Command text="gh auth login" />
          </div>
        </Item>
      </Group>
      <h3 className="mt-6 mb-0.5 text-[11.5px] font-medium text-fg-3">GitLab</h3>
      <p className="mb-1.5 text-[11.5px] leading-relaxed text-fg-3/80">
        A personal access token with read_api shows merge requests and pipelines; api also lets you retry and cancel. It is stored encrypted in
        your keyring and only ever sent to this address.
      </p>
      <Row className="space-y-3">
        {connected ? (
          <div data-gitlab-connected className="flex items-center gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg-2">
              <KeyRound size={15} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[13px] font-medium text-fg">
                {info.url!.replace(/^https?:\/\//, '')}
                <Badge tone={info.stored === 'keyring' ? 'ok' : 'warn'}>{info.stored === 'keyring' ? 'Stored encrypted' : 'Until wusel quits'}</Badge>
              </div>
              <div className="mt-0.5 text-[11.5px] text-fg-3">
                {info.user ? `Signed in as @${info.user}` : 'Token kept'}
                {info.stored === 'memory' && ' · no keyring to encrypt it, so nothing was written to disk'}
              </div>
            </div>
            <Btn kind="ghost" className="h-7 px-2 text-[11.5px]" onClick={() => void run('test')} disabled={!!busy}>
              Test connection
            </Btn>
            <Btn kind="ghost" className="h-7 px-2 text-[11.5px]" onClick={() => setEditing(true)}>
              Change…
            </Btn>
            <Btn kind="ghost" className="h-7 px-2 text-[11.5px]" aria-label="Remove the GitLab token" onClick={() => void run('remove')} disabled={!!busy}>
              <Trash2 size={13} />
            </Btn>
          </div>
        ) : (
          <>
            <Field label="Address" value={url} onChange={setUrl} placeholder="https://gitlab.example.com" type="url" mono name="gitlab-url" />
            <Field
              label="Personal access token"
              value={token}
              onChange={setToken}
              placeholder="glpat-…"
              type="password"
              mono
              name="gitlab-token"
              hint={
                <>
                  User settings → Access tokens on your GitLab. Scope <code className="font-mono">read_api</code>, or <code className="font-mono">api</code> to retry and cancel.
                </>
              }
            />
            <div className="flex items-center gap-2">
              <Btn kind="secondary" onClick={() => void run('test')} disabled={!url.trim() || !token.trim() || !!busy} data-gitlab-test>
                {busy === 'test' ? 'Testing…' : 'Test connection'}
              </Btn>
              <Btn kind="primary" onClick={() => void run('save')} disabled={!url.trim() || !token.trim() || !!busy}>
                {busy === 'save' ? 'Saving…' : 'Save'}
              </Btn>
              {editing && (
                <Btn kind="ghost" onClick={() => setEditing(false)}>
                  Cancel
                </Btn>
              )}
            </div>
          </>
        )}
        {test && (
          <p data-gitlab-result={test.ok ? 'ok' : 'fail'} className={cn('text-[12px] leading-relaxed', test.ok ? 'text-[var(--ok-text)]' : 'text-[var(--bad-text)]')}>
            {test.message}
          </p>
        )}
        {error && <ErrorText>{error}</ErrorText>}
      </Row>
      <Group title="Status" className="mt-6">
        <PrefSwitch k="forge.dots" label="Pipeline dots" text="A small dot on a session's tab and board card: running, failed or passed, when its branch has a pipeline." />
      </Group>
    </>
  )
}
