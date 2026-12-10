// The Vault tab (`@vault`): the vault in a pane of its own, beside the sessions. The view itself is the side
// panel's (side/Vault.tsx), loaded on first use; this tab keeps its open note in lib/vault.ts so it survives a
// reload and a side panel can send it a note.
import { lazy, Suspense } from 'react'
import { VAULT } from '@/lib/layout'
import { useVaultNote, useVaultRoot } from '@/lib/vault'
import { openSettings } from '@/settings/store'

/** A pane of half a window already has room for the tree beside the note; the side panel asks for more. */
const WIDE_TAB = 520

const VaultView = lazy(() => import('./side/Vault').then((m) => ({ default: m.VaultView })))

export function VaultPane() {
  const root = useVaultRoot()
  const [note, setNote] = useVaultNote(VAULT)
  if (root === undefined) return null
  // App drops the tab when the folder is unset; this covers the moment in between.
  if (!root)
    return (
      <div className="grid h-full place-items-center px-6 text-center text-[12.5px] text-fg-3">
        <div>
          <p>No vault folder is set.</p>
          <button
            onClick={() => openSettings('vault')}
            className="mt-3 h-7 rounded-md border border-line px-3 text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
          >
            Settings
          </button>
        </div>
      </div>
    )
  return (
    <div data-vault-pane className="h-full min-h-0 bg-surface">
      <Suspense fallback={null}>
        <VaultView view={VAULT} note={note} setNote={setNote} wideAt={WIDE_TAB} />
      </Suspense>
    </div>
  )
}
