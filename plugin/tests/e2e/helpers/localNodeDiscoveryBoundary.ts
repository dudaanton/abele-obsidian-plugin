type LocalDiscoveryApp = {
  loadLocalStorage(key: string): unknown
  saveLocalStorage(key: string, value: unknown): void
  workspace: {
    getLeavesOfType(type: string): { view: { refreshLocalDiscovery?: () => void } }[]
  }
}

type PreviousDiscoveryState = { value: unknown }

/** Run in the Obsidian page before any e2e file can open the node sidebar. */
export function beginLocalNodeDiscoveryIsolation(
  app: LocalDiscoveryApp,
  fixtureStateDir: string
): PreviousDiscoveryState {
  const key = 'abele-node-local-state-dir'
  const previous = { value: app.loadLocalStorage(key) }
  app.saveLocalStorage(key, fixtureStateDir)
  for (const leaf of app.workspace.getLeavesOfType('abele-node-sidebar'))
    leaf.view.refreshLocalDiscovery?.()
  return previous
}

/** Restore the device-local preference after the e2e run. */
export function endLocalNodeDiscoveryIsolation(
  app: LocalDiscoveryApp,
  previous: PreviousDiscoveryState
): void {
  app.saveLocalStorage('abele-node-local-state-dir', previous.value)
  for (const leaf of app.workspace.getLeavesOfType('abele-node-sidebar'))
    leaf.view.refreshLocalDiscovery?.()
}
