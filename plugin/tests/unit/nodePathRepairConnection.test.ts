import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { ChannelError } from '@abele/channel-protocol'
import { NodeConnection, NodeService } from '@/node/NodeService'
vi.mock('@/node/NodePathObsidianActions', () => ({
  revokeNodePathChatApprovals: vi.fn(async () => {}),
}))
vi.mock('@/agents/AgentsService', () => ({
  AgentsService: { getInstance: () => ({ setNodes() {} }) },
}))
it.each(['success', 'settings save', 'handshake'] as const)(
  'preserves the retained connection on re-pair with %s',
  async (scenario) => {
    const target = {
      profile: 'paired-wss-v1',
      expected_node_id: 'sample-node',
      installation_id: 'sample-installation',
      node_fingerprint: 'a'.repeat(64),
      public_key: {
        kty: 'EC',
        crv: 'P-256',
        x: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        y: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      },
      url: 'wss://sample.invalid:8443',
    }
    const device = {
      node_id: target.expected_node_id,
      installation_id: target.installation_id,
      node_fingerprint: target.node_fingerprint,
      public_key: target.public_key,
      endpoint: target.url,
    }
    const registration = {
      id: 'sample-registration',
      label: 'Sample node',
      profile: target.profile,
      expectedNodeId: target.expected_node_id,
      installationId: target.installation_id,
      url: target.url,
      nodeFingerprint: target.node_fingerprint,
      publicKey: target.public_key,
    }
    const candidateStore = {
      transaction: async (work: any) => work({ node_id: target.expected_node_id }),
      close: vi.fn(),
    }
    const candidate = {
      connected: true,
      target,
      store: candidateStore,
      disconnect: vi.fn(async () => {}),
    }
    const oldClient = { target: { ...target, url: 'wss://previous.invalid:8443' } }
    const originalStub = {
      client: oldClient,
      store: {},
      destroy: vi.fn(),
      refreshAuthorization: vi.fn(async () => {}),
      connect: vi.fn(async () => {}),
      start: vi.fn(),
    }
    const error = new Error('Sample replacement failed')
    let reads = 0
    const retained = {
      target: oldClient.target,
      connected: false,
      describe() {
        return this.request('node.describe', {})
      },
      request: vi.fn(async (_method: string, _params: unknown) => {
        if (++reads === 2) throw new ChannelError('outcome_unknown')
        return {}
      }),
      connect: vi.fn(async (admit: () => Promise<void>) => {
        if (scenario === 'handshake' && retained.connect.mock.calls.length === 1) throw error
        retained.connected = true
        await admit()
      }),
      disconnect: vi.fn(async () => {
        retained.connected = false
      }),
    }
    const connection = new NodeConnection(retained as never, { close() {} } as never)
    const save = vi.fn(async () => {}).mockRejectedValueOnce(error)
    if (scenario === 'settings save')
      connection.obsidian = {
        connectionChanged: save,
        disconnected: vi.fn(),
        tick: vi.fn(async () => {}),
        destroy: vi.fn(async () => {}),
      } as never
    vi.spyOn(connection, 'refreshDelegations').mockResolvedValue()
    const original = scenario === 'success' ? originalStub : connection
    const service = {
      registry: { list: () => [registration], addPaired: vi.fn() },
      nodes: ref([registration]),
      connections: new Map([[registration.id, original]]),
      deviceKeys: { load: async () => device, finishEnrollment: vi.fn() },
    }
    const adopt = () =>
      NodeService.prototype.adoptPaired.call(
        service as never,
        'Sample repaired node',
        candidate as never,
        candidateStore as never
      )
    if (scenario !== 'success') {
      vi.useFakeTimers()
      try {
        await expect(adopt()).rejects.toBe(error)
        if (scenario === 'settings save') {
          expect(reads).toBe(3)
          expect(save).toHaveBeenCalledOnce()
        }
        expect(retained.connected).toBe(false)
        expect(retained.connect).toHaveBeenCalledOnce()
        await vi.advanceTimersByTimeAsync(2000)
        expect(retained.connect).toHaveBeenCalledTimes(2)
        expect(connection.state.value).toBe('connected')
        expect(service.connections.get(registration.id)).toBe(connection)
      } finally {
        connection.destroy()
        vi.useRealTimers()
      }
      return
    }
    await adopt()
    expect(service.connections.get(registration.id)).toBe(original)
    expect(originalStub.destroy).not.toHaveBeenCalled()
    expect(original.client).toBe(oldClient)
    expect(oldClient.target.url).toBe(target.url)
    expect(originalStub.connect).toHaveBeenCalledOnce()
    expect(candidate.disconnect).toHaveBeenCalledOnce()
    expect(candidateStore.close).toHaveBeenCalledOnce()
    connection.destroy()
  }
)
