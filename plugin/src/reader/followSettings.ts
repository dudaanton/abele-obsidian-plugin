import { effectScope, watch } from 'vue'
import { AbeleConfig } from '@/services/AbeleConfig'

/** A book view owns this subscription until it closes. */
export function followReaderSettings(changed: () => void): () => void {
  // These settings are plain fields, published by version updates or saves.
  // The watcher must outlive whichever screen happened to open the tab.
  const config = AbeleConfig.getInstance()
  const key = () => JSON.stringify({ reader: config.reader, aiEnabled: !!config.ai?.enabled })
  let previous = key()
  const publish = () => {
    const current = key()
    if (current === previous) return
    changed()
    // A listener can fail during a renderer transition. The save notification must
    // retry that publication rather than remember settings which never reached the page.
    previous = current
  }
  const scope = effectScope(true)
  scope.run(() => watch(config.version, publish))
  const stopSaved = config.onSaved(publish)
  return () => {
    scope.stop()
    stopSaved()
  }
}
