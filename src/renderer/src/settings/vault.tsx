// Settings → Vault: the folder of notes the side panel's Vault tab shows. Without one, the tab is nowhere.
// Main checks the folder and stores it in config.json as `vault`.
import { FolderOpen } from 'lucide-react'
import { useState } from 'react'
import { useVaultRoot } from '@/lib/vault'
import { Btn, ErrorText, errText } from '../setup/parts'
import { Group, Item } from './ui'

export function VaultSettings() {
  const root = useVaultRoot()
  const [typed, setTyped] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const value = typed ?? root ?? ''
  const set = async (path: string | null): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await window.vault.setRoot(path)
      setTyped(null)
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const pick = async (): Promise<void> => {
    const dir = await window.vault.pickRoot()
    if (dir) await set(dir)
  }
  const changed = typed !== null && typed.trim() !== (root ?? '')
  return (
    <div data-settings-vault>
      <Group
        title="Folder"
        text="A folder of Markdown notes, like an Obsidian vault. The Vault tab in each session’s side panel shows it, and agents can write to it. LARP reads and writes files only inside it and never touches its .obsidian folder."
      >
        <div className="flex items-center gap-2 px-3.5 py-3">
          <input
            data-vault-root
            value={value}
            spellCheck={false}
            placeholder="~/notes"
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && changed && void set(value)}
            className="h-8 min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-2.5 font-mono text-[12px] text-fg outline-none placeholder:text-fg-3 focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          />
          {changed ? (
            <Btn kind="primary" disabled={busy} onClick={() => void set(value)}>
              Save
            </Btn>
          ) : (
            <Btn disabled={busy} onClick={() => void pick()}>
              <FolderOpen size={13} /> Choose…
            </Btn>
          )}
        </div>
        {root && (
          <Item label="Stop showing the vault" text="The Vault tab goes away from every side panel. The folder stays as it is.">
            <Btn kind="ghost" disabled={busy} onClick={() => void set(null)}>
              Remove
            </Btn>
          </Item>
        )}
      </Group>
      {error && (
        <div className="mt-2">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </div>
  )
}
