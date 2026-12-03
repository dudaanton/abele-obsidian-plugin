// Exact labels used by node e2e fixtures. An unknown registration still fails a clean-vault guard.
export const fixtureLabels = [
  'Attach fixture',
  'Editing fixture',
  'Program fixture',
  'Recording fixture',
  'Requests fixture',
  'Sample compare node',
  'Sample delegation node',
  'Sample files node',
  'Sample guarded node',
  'Sample node',
  'Sample path node',
  'Sample recovery node',
  'Sample repository node',
  'Sample stream node',
  'Sample tree node',
  'Sample workstation',
  'Trace fixture',
]

/** Refuse an accidental Connect on a host installation in the shared e2e window. */
export function installNodeFixtureRegistrationGuard(
  service: { add: (label: string, ...args: any[]) => Promise<unknown> },
  labels: string[]
): void {
  if (
    (service.add as typeof service.add & { __abeleNodeFixtureGuard?: boolean })
      .__abeleNodeFixtureGuard
  )
    return
  const allowed = new Set(labels)
  const original = service.add.bind(service)
  const guarded = async (label: string, ...args: any[]) => {
    if (!allowed.has(label)) throw new Error('Node e2e refused a non-fixture registration')
    return original(label, ...args)
  }
  Object.assign(guarded, { __abeleNodeFixtureGuard: true, __abeleOriginalAdd: service.add })
  service.add = guarded
}

export function uninstallNodeFixtureRegistrationGuard(service: {
  add: (label: string, ...args: any[]) => Promise<unknown>
}): void {
  const guarded = service.add as typeof service.add & { __abeleOriginalAdd?: typeof service.add }
  if (guarded.__abeleOriginalAdd) service.add = guarded.__abeleOriginalAdd
}

/** Reinstall after an app reload, which creates a fresh NodeService instance. */
export function nodeFixtureRegistrationGuard(): string {
  return `(()=>{(${installNodeFixtureRegistrationGuard.toString()})(window.__abeleTest.NodeService.getInstance(),${JSON.stringify(fixtureLabels)});return 'node fixture registration guarded'})()`
}

export function removeNodeFixtureRegistrationGuard(): string {
  return `(()=>{(${uninstallNodeFixtureRegistrationGuard.toString()})(window.__abeleTest.NodeService.getInstance());return 'node fixture registration guard removed'})()`
}

/** Remove only registrations created by this fixture, including one whose id was not returned. */
export function nodeFixtureRegistryCleanup(labels: string[], ids: string[] = []): string {
  return `(()=>{const nodes=window.__abeleTest.NodeService.getInstance(),labels=new Set(${JSON.stringify(labels)}),ids=new Set(${JSON.stringify(ids)});for(const node of nodes.registry.list())if(labels.has(node.label)||ids.has(node.id))nodes.remove(node.id);if(nodes.registry.list().some(node=>labels.has(node.label)||ids.has(node.id)))throw Error('Fixture registrations remain');return 'fixture registrations removed'})()`
}

/** Start a clean-registry fixture after removing registrations left by known test fixtures. */
export function cleanNodeFixtureRegistry(): string {
  return `(()=>{const nodes=window.__abeleTest.NodeService.getInstance(),labels=new Set(${JSON.stringify(fixtureLabels)});for(const node of nodes.registry.list())if(labels.has(node.label))nodes.remove(node.id);const remaining=nodes.registry.list();if(remaining.length)throw Error('Use a clean node registry fixture: '+remaining.map(node=>node.label).join(', '));return 'clean node registry fixture'})()`
}
