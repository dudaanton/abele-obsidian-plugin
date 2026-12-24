import * as protocol from '@abele/node-protocol'
import type { NodeClient } from '@abele/node-client'

/** New file RPCs are supplied by the versioned NodePathClient, never synthesized with shell or raw owner RPCs. */
export async function nodePathCall<T>(
  client: NodeClient,
  method: string,
  params: unknown,
  safe: <V>(work: () => Promise<V>) => Promise<V>
): Promise<T> {
  const fn = await nodePathMethod(client, method, safe)
  return safe(() => fn(params) as Promise<T>)
}
export async function nodePathMethod(
  client: NodeClient,
  method: string,
  safe: <V>(work: () => Promise<V>) => Promise<V>
): Promise<(params: unknown, operation?: string) => Promise<unknown>> {
  const adapter = (client as unknown as { nodePath?: Record<string, unknown> }).nodePath
  const fn = adapter?.[method]
  if (typeof fn !== 'function')
    throw new Error(`This node client does not support ${method}; update the node and plugin`)
  const capability = method === 'search' ? 'node_path_v2' : 'node_path_file_operations'
  if (!supportsCapability(await safe(() => client.describe()), capability))
    throw new Error(`This node does not support ${capability}; update the node`)
  return (params, operation) => fn.call(adapter, params, operation) as Promise<unknown>
}

export function supportsCapability(raw: unknown, name: string): boolean {
  if (!raw || typeof raw !== 'object' || !('capabilities' in raw)) return false
  const node = raw.capabilities
  if (!node || typeof node !== 'object' || !('capabilities' in node)) return false
  const flags = node.capabilities
  if (!flags || typeof flags !== 'object') return false
  const capability = protocol.CapabilitySchema.safeParse(Reflect.get(flags, name))
  return capability.success && capability.data.status === 'supported'
}
