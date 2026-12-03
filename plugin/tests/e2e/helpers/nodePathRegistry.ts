// Exact labels used by node e2e fixtures. An unknown registration still fails a clean-vault guard.
const fixtureLabels = [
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

/** Remove only registrations created by this fixture, including one whose id was not returned. */
export function nodeFixtureRegistryCleanup(labels: string[], ids: string[] = []): string {
  return `(()=>{const nodes=window.__abeleTest.NodeService.getInstance(),labels=new Set(${JSON.stringify(labels)}),ids=new Set(${JSON.stringify(ids)});for(const node of nodes.registry.list())if(labels.has(node.label)||ids.has(node.id))nodes.remove(node.id);if(nodes.registry.list().some(node=>labels.has(node.label)||ids.has(node.id)))throw Error('Fixture registrations remain');return 'fixture registrations removed'})()`
}

/** Start a clean-registry fixture after removing registrations left by known test fixtures. */
export function cleanNodeFixtureRegistry(): string {
  return `(()=>{const nodes=window.__abeleTest.NodeService.getInstance(),labels=new Set(${JSON.stringify(fixtureLabels)});for(const node of nodes.registry.list())if(labels.has(node.label))nodes.remove(node.id);const remaining=nodes.registry.list();if(remaining.length)throw Error('Use a clean node registry fixture: '+remaining.map(node=>node.label).join(', '));return 'clean node registry fixture'})()`
}
