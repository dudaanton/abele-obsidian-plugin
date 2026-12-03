import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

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

const localFixtureKey = 'abele-e2e-local-node-fixture'

type LocalIdentity = { nodeId?: string; port?: string }

/** Read the local installation's public runtime identity, never its credentials. */
function hostLocalIdentity(): LocalIdentity {
  try {
    const raw = JSON.parse(
      readFileSync(join(homedir(), '.local', 'state', 'abele-node', 'daemon.lock'), 'utf8')
    ) as { node_id?: unknown; port?: unknown }
    return {
      ...(typeof raw.node_id === 'string' ? { nodeId: raw.node_id } : {}),
      ...(Number.isInteger(raw.port) ? { port: String(raw.port) } : {}),
    }
  } catch {
    return {}
  }
}

/** Refuse an accidental Connect on a host installation in the shared e2e window. */
export function installNodeFixtureRegistrationGuard(
  service: { add: (label: string, ...args: any[]) => Promise<unknown> },
  labels: string[],
  blocked: LocalIdentity = {}
): void {
  // NodeService can replace its singleton without reloading the window. Guard its method
  // owner so each new instance remains subject to the same fixture boundary.
  const owner = Object.prototype.hasOwnProperty.call(service, 'add')
    ? service
    : (Object.getPrototypeOf(service) as typeof service)
  if (
    (owner.add as typeof service.add & { __abeleNodeFixtureGuard?: boolean })
      .__abeleNodeFixtureGuard
  )
    return
  const allowed = new Set(labels)
  const fixtures = new Map<string, string>()
  const original = owner.add
  const guarded = async function (this: typeof service, label: string, ...args: any[]) {
    let port = ''
    try {
      port = new URL(String(args[0])).port
    } catch {
      // An invalid endpoint is still refused unless it belongs to a named synthetic fixture.
    }
    const nodeId = typeof args[2] === 'string' ? args[2] : ''
    const fixtureNodeId = fixtures.get(port)
    if (
      (blocked.port && port === blocked.port) ||
      (blocked.nodeId && nodeId === blocked.nodeId) ||
      (fixtureNodeId && nodeId && nodeId !== fixtureNodeId) ||
      (!allowed.has(label) && !fixtureNodeId)
    )
      throw new Error('Node e2e refused a non-fixture registration')
    // The local settings form supplies label, URL and token. Pin the already authorized
    // fixture identity as NodeService's fourth argument so its handshake verifies it.
    if (fixtureNodeId && !nodeId) {
      const pinned = [...args]
      pinned[2] = fixtureNodeId
      return original.call(this, label, ...pinned)
    }
    return original.call(this, label, ...args)
  }
  Object.assign(guarded, {
    __abeleNodeFixtureGuard: true,
    __abeleOriginalAdd: original,
    __abeleAllowFixture: (nodeId: string, url: string) => {
      const port = new URL(url).port
      if (!nodeId || !port || nodeId === blocked.nodeId || port === blocked.port)
        throw new Error('Node e2e refused a non-fixture registration')
      fixtures.set(port, nodeId)
    },
  })
  owner.add = guarded
}

export function uninstallNodeFixtureRegistrationGuard(service: {
  add: (label: string, ...args: any[]) => Promise<unknown>
}): void {
  const owner = Object.prototype.hasOwnProperty.call(service, 'add')
    ? service
    : (Object.getPrototypeOf(service) as typeof service)
  const guarded = owner.add as typeof service.add & { __abeleOriginalAdd?: typeof service.add }
  if (guarded.__abeleOriginalAdd) owner.add = guarded.__abeleOriginalAdd
}

/** Reinstall after an app reload, which creates a fresh NodeService instance. */
export function nodeFixtureRegistrationGuard(blocked = hostLocalIdentity()): string {
  return `(()=>{(${installNodeFixtureRegistrationGuard.toString()})(window.__abeleTest.NodeService.getInstance(),${JSON.stringify(fixtureLabels)},${JSON.stringify(blocked)});return 'node fixture registration guarded'})()`
}

export function removeNodeFixtureRegistrationGuard(): string {
  return `(()=>{(${uninstallNodeFixtureRegistrationGuard.toString()})(window.__abeleTest.NodeService.getInstance());return 'node fixture registration guard removed'})()`
}

/** Remove only registrations created by this fixture, including one whose id was not returned. */
export function nodeFixtureRegistryCleanup(labels: string[], ids: string[] = []): string {
  return `(()=>{const nodes=window.__abeleTest.NodeService.getInstance(),labels=new Set(${JSON.stringify(labels)}),ids=new Set(${JSON.stringify(ids)}),fixture=app.loadLocalStorage(${JSON.stringify(localFixtureKey)});const matches=node=>labels.has(node.label)||ids.has(node.id)||!!(fixture&&node.expectedNodeId===fixture.nodeId&&new URL(node.url).port===fixture.port);for(const node of nodes.registry.list())if(matches(node))nodes.remove(node.id);if(nodes.registry.list().some(matches))throw Error('Fixture registrations remain');app.saveLocalStorage(${JSON.stringify(localFixtureKey)},null);return 'fixture registrations removed'})()`
}

/** Start a clean-registry fixture after removing registrations left by known test fixtures. */
export function cleanNodeFixtureRegistry(): string {
  return `(()=>{const nodes=window.__abeleTest.NodeService.getInstance(),labels=new Set(${JSON.stringify(fixtureLabels)}),fixture=app.loadLocalStorage(${JSON.stringify(localFixtureKey)});for(const node of nodes.registry.list())if(labels.has(node.label)||(fixture&&node.expectedNodeId===fixture.nodeId&&new URL(node.url).port===fixture.port))nodes.remove(node.id);app.saveLocalStorage(${JSON.stringify(localFixtureKey)},null);const remaining=nodes.registry.list();if(remaining.length)throw Error('Use a clean node registry fixture: '+remaining.map(node=>node.label).join(', '));return 'clean node registry fixture'})()`
}
