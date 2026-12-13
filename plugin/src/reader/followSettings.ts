import { AbeleConfig } from '@/services/AbeleConfig'

/** A book view owns this subscription until it closes. */
export function followReaderSettings(changed: () => void): () => void {
  // These settings are plain fields. Follow their publication directly instead of
  // depending on a Vue job owned by whichever screen happened to open the tab.
  const config = AbeleConfig.getInstance()
  const key = () => JSON.stringify({ reader: config.reader, aiEnabled: !!config.ai?.enabled })
  let previous = key()
  return config.onSaved(() => {
    const current = key()
    if (current === previous) return
    previous = current
    changed()
  })
}
