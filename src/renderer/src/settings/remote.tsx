// Settings → Remote & Nodes: configure Tailscale Serve on this machine, pair Desktop/Android devices,
// export a multi-node Android bundle, and connect to remote Tailscale nodes.
import { Check, Copy, Plus, QrCode, RefreshCw, Smartphone, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { PairOffer, RemotePeer, RemoteStatus } from '../../../../shared/remote.mts'
import { DEFAULT_REMOTE_PORT, DEFAULT_SERVE_PORT } from '../../../../shared/remote.mts'
import { useNodes } from '@/lib/nodes'
import { Btn, ErrorText } from '../setup/parts'
import { Group, Item, Switch } from './ui'

export function RemoteSettings() {
  const nodes = useNodes()
  const [status, setStatus] = useState<RemoteStatus | null>(null)
  const [peers, setPeers] = useState<RemotePeer[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [offer, setOffer] = useState<PairOffer | null>(null)
  const [bundle, setBundle] = useState<{ uri: string; count: number; skipped: string[] } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [pairInput, setPairInput] = useState('')
  const [pairing, setPairing] = useState(false)
  const [portDraft, setPortDraft] = useState(String(DEFAULT_REMOTE_PORT))
  const [servePortDraft, setServePortDraft] = useState(String(DEFAULT_SERVE_PORT))
  const [nameDraft, setNameDraft] = useState('')

  const load = useCallback(async () => {
    setError(null)
    try {
      const [s, p] = await Promise.all([
        window.larp.remoteStatus(),
        window.larp.remotePeers().catch(() => ({ peers: [] as RemotePeer[] }))
      ])
      setStatus(s)
      setPeers(p.peers)
      setPortDraft(String(s.config.port))
      setServePortDraft(String(s.config.servePort))
      setNameDraft(s.config.name ?? '')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const copyText = (key: string, value: string): void => {
    window.larp.copy(value)
    setCopied(key)
    setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500)
  }

  const toggleRemote = async (enabled: boolean): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const next = await window.larp.remoteConfig({ enabled, configureServe: true })
      setStatus(next)
      if (next.serveError) setError(`Tailscale Serve: ${next.serveError}`)
      if (!enabled) setOffer(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const saveConfig = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const port = Number(portDraft)
      const servePort = Number(servePortDraft)
      const next = await window.larp.remoteConfig({
        port,
        servePort,
        name: nameDraft.trim() || null,
        configureServe: status?.config.enabled === true
      })
      setStatus(next)
      if (next.serveError) setError(`Tailscale Serve: ${next.serveError}`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const createOffer = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    setBundle(null)
    try {
      setOffer(await window.larp.remotePair(undefined, 'Device'))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const createAndroidBundle = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    setOffer(null)
    try {
      setBundle(await window.larp.exportRemoteBundle('Android'))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const revokeClient = async (id: string): Promise<void> => {
    setError(null)
    try {
      await window.larp.remoteRevoke(id)
      await load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const addNode = async (): Promise<void> => {
    if (!pairInput.trim()) return
    setPairing(true)
    setError(null)
    try {
      await window.larp.addRemoteNode(pairInput.trim())
      setPairInput('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPairing(false)
    }
  }

  const removeNode = async (id: string): Promise<void> => {
    setError(null)
    try {
      await window.larp.removeRemoteNode(id)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const remoteNodes = nodes.filter((n) => !n.local)
  const otherPeers = peers.filter((p) => !p.self)

  return (
    <div className="space-y-6">
      {error && <ErrorText>{error}</ErrorText>}

      <Group title="This node (Tailscale Serve)">
        <Item
          label="Accept remote connections"
          text={
            status?.tailscale.running
              ? `Tailscale connected as ${status.tailscale.userLogin ?? 'unknown'} · ${status.serveUrl ?? 'MagicDNS unavailable'}`
              : status?.tailscale.error ?? 'Checking Tailscale status…'
          }
        >
          <Switch
            label="Accept remote connections"
            on={status?.config.enabled === true}
            disabled={busy || !status}
            onChange={(v) => void toggleRemote(v)}
          />
        </Item>

        {status && (
          <>
            <Item label="Node name" text="Shown on session badges and in the Android app.">
              <input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                placeholder={status.node.hostname}
                className="h-8 w-44 rounded-lg border border-line bg-surface-2 px-2.5 text-[12.5px] text-fg outline-none focus:border-[var(--ring)]"
              />
            </Item>
            <Item label="Ports" text="Loopback daemon port (127.0.0.1) and Tailscale Serve HTTPS port.">
              <div className="flex items-center gap-2">
                <input
                  value={portDraft}
                  onChange={(e) => setPortDraft(e.target.value)}
                  aria-label="Loopback port"
                  className="h-8 w-20 rounded-lg border border-line bg-surface-2 px-2 font-mono text-[12px] text-fg outline-none focus:border-[var(--ring)]"
                />
                <span className="text-[11px] text-fg-3">→ HTTPS</span>
                <input
                  value={servePortDraft}
                  onChange={(e) => setServePortDraft(e.target.value)}
                  aria-label="Tailscale Serve HTTPS port"
                  className="h-8 w-20 rounded-lg border border-line bg-surface-2 px-2 font-mono text-[12px] text-fg outline-none focus:border-[var(--ring)]"
                />
                <Btn onClick={() => void saveConfig()} disabled={busy}>
                  Save
                </Btn>
              </div>
            </Item>
            <Item label="Pair another device" text="Creates a 5-minute one-time Tailscale pairing URI for Desktop, CLI, or Android.">
              <div className="flex items-center gap-2">
                <Btn onClick={() => void createOffer()} disabled={busy || !status.config.enabled}>
                  <QrCode size={13} /> Pair this node
                </Btn>
                <Btn onClick={() => void createAndroidBundle()} disabled={busy}>
                  <Smartphone size={13} /> Android bundle
                </Btn>
              </div>
            </Item>
          </>
        )}
      </Group>

      {offer && (
        <div className="rounded-xl border border-brand/30 bg-brand-soft/40 p-3.5 text-[12.5px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-fg">One-time pairing URI for {offer.name}</span>
            <Btn onClick={() => copyText('offer', offer.uri)}>
              {copied === 'offer' ? <Check size={13} /> : <Copy size={13} />} {copied === 'offer' ? 'Copied' : 'Copy URI'}
            </Btn>
          </div>
          <p className="mt-1.5 break-all rounded-lg bg-surface px-2.5 py-2 font-mono text-[11px] text-fg-2 select-all">{offer.uri}</p>
          <p className="mt-1.5 text-[11.5px] text-fg-3">
            Paste this into another desktop’s Remote settings, run <code className="font-mono">larp remote add &quot;…&quot;</code>, or paste/scan in the Android app.
          </p>
        </div>
      )}

      {bundle && (
        <div className="rounded-xl border border-brand/30 bg-brand-soft/40 p-3.5 text-[12.5px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-fg">
              Android multi-node bundle ({bundle.count} node{bundle.count === 1 ? '' : 's'})
            </span>
            <Btn onClick={() => copyText('bundle', bundle.uri)}>
              {copied === 'bundle' ? <Check size={13} /> : <Copy size={13} />} {copied === 'bundle' ? 'Copied' : 'Copy bundle'}
            </Btn>
          </div>
          <p className="mt-1.5 break-all rounded-lg bg-surface px-2.5 py-2 font-mono text-[11px] text-fg-2 select-all">{bundle.uri}</p>
          {bundle.skipped.length > 0 && (
            <p className="mt-1.5 text-[11.5px] text-fg-3">Skipped: {bundle.skipped.join(', ')}</p>
          )}
        </div>
      )}

      <Group title="Connected remote nodes">
        <div className="p-3">
          <div className="flex items-center gap-2">
            <input
              value={pairInput}
              onChange={(e) => setPairInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void addNode()}
              placeholder="Paste atlas://pair?v=1&url=https://….ts.net:8443&code=…"
              className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-2.5 font-mono text-[12px] text-fg outline-none focus:border-[var(--ring)]"
            />
            <Btn onClick={() => void addNode()} disabled={pairing || !pairInput.trim()}>
              <Plus size={13} /> {pairing ? 'Pairing…' : 'Add node'}
            </Btn>
          </div>
        </div>
        {remoteNodes.length === 0 ? (
          <div className="px-3.5 pb-3 text-[12px] text-fg-3">
            No remote nodes connected yet. Run <code className="font-mono">larp remote enable &amp;&amp; larp remote pair</code> on another Tailscale machine and paste the URI above.
          </div>
        ) : (
          remoteNodes.map((n) => (
            <Item
              key={n.id}
              label={`${n.name} (${n.status})`}
              text={n.error ? `${n.url} · ${n.error}` : `${n.url}${n.identity ? ` · v${n.identity.version} · ${n.identity.platform}` : ''}`}
            >
              <Btn onClick={() => void removeNode(n.id)}>
                <Trash2 size={13} /> Remove
              </Btn>
            </Item>
          ))
        )}
      </Group>

      {status && status.clients.length > 0 && (
        <Group title="Paired devices on this node">
          {status.clients.map((c) => (
            <Item
              key={c.id}
              label={c.name}
              text={`${c.userLogin ?? 'Tailscale user'} · paired ${new Date(c.createdAt).toLocaleDateString()}`}
            >
              <Btn onClick={() => void revokeClient(c.id)}>Revoke</Btn>
            </Item>
          ))}
        </Group>
      )}

      {otherPeers.length > 0 && (
        <Group title="Other Tailscale peers">
          <div className="flex items-center justify-between px-3.5 pt-2.5 pb-1">
            <span className="text-[11.5px] text-fg-3">Machines visible on your tailnet</span>
            <Btn onClick={() => void load()}>
              <RefreshCw size={12} /> Refresh
            </Btn>
          </div>
          {otherPeers.slice(0, 12).map((p) => (
            <Item
              key={p.dnsName || p.hostName}
              label={p.hostName}
              text={`${p.dnsName || p.ips[0] || 'no DNS'} · ${p.os} · ${p.online ? 'online' : 'offline'}`}
            >
              <span className="font-mono text-[11px] text-fg-3">{p.online ? 'Ready' : 'Offline'}</span>
            </Item>
          ))}
        </Group>
      )}
    </div>
  )
}
