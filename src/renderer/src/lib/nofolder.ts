// Where a session started with "No folder" runs (Settings → Projects), read again when the settings change it.
import { useEffect, useState } from 'react'
import type { NoFolder } from '../../../../shared/setup'

/** Sent by Settings → Projects after a change of the folder or of the project folders. */
export const NO_FOLDER_EVENT = 'wusel:no-folder'

export function useNoFolder(): NoFolder | null {
  const [nf, setNf] = useState<NoFolder | null>(null)
  useEffect(() => {
    let alive = true
    const read = (): void => void window.wusel.noFolder().then((x) => alive && setNf(x), () => {})
    read()
    addEventListener(NO_FOLDER_EVENT, read)
    addEventListener('wusel:roots', read)
    return () => {
      alive = false
      removeEventListener(NO_FOLDER_EVENT, read)
      removeEventListener('wusel:roots', read)
    }
  }, [])
  return nf
}
