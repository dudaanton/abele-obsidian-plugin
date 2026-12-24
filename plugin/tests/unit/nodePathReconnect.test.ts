import { expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { ChannelError } from '@abele/channel-protocol'
import { NodePathService } from '@/node/NodePathService'

const fixture = vi.hoisted(() => ({
  state: undefined as any,
  epoch: undefined as any,
  calls: [] as string[],
  failures: [] as unknown[],
  reported: undefined as unknown[] | undefined,
  mode: 'files',
  panelFailure: undefined as unknown,
}))
vi.mock('@/stores/GlobalStore', () => ({
  GlobalStore: { getInstance: () => ({ app: { loadLocalStorage() {}, saveLocalStorage() {} } }) },
}))
vi.mock('@/node/NodeService', () => ({
  NodeService: {
    getInstance: () => ({
      nodes: ref([{ id: 'sample-registration', expectedNodeId: 'sample-node' }]),
      connection: () => ({
        state: fixture.state,
        healthEpoch: fixture.epoch,
        client: {},
        connect: async () => {},
      }),
    }),
  },
}))
vi.mock('@/node/NodePathModel', () => ({
  NodePathModel: class {
    online = ref(false)
    folders = ref([])
    targets = ref([])
    inspections = ref({})
    selected = ref('sample-folder')
    receivedAt = ref(0)
    current = ref({ id: 'sample-folder' })
    panelMode = ref(fixture.mode)
    restoreSnapshot() {}
    async start() {}
    async refresh() {
      fixture.calls.push('catalogue')
      if (fixture.failures.length) throw fixture.failures.shift()
    }
    async select(id: string) {
      fixture.calls.push(`watch:${id}`)
    }
    // Mirrors NodePathModel.reconnected: re-list, then reselect with a fresh watch.
    async reconnected() {
      await this.refresh()
      await this.select(this.current.value.id)
    }
    async refreshCurrent() {
      fixture.calls.push('old-watch')
    }
    connectionRecovered() {}
    async loadPanelPulls() {
      fixture.calls.push('pulls')
      throw fixture.panelFailure
    }
    async loadPanelHistory() {
      fixture.calls.push('history')
      throw fixture.panelFailure
    }
    report(error: unknown) {
      if (fixture.reported) return void fixture.reported.push(error)
      throw error
    }
    destroy() {}
  },
}))

it('re-reads the catalogue and acquires a new folder watch after reconnection', async () => {
  fixture.state = ref('offline')
  fixture.calls = []
  const service = NodePathService.getInstance()
  try {
    await service.ready('sample-registration')
    fixture.state.value = 'connected'
    await nextTick()
    await Promise.resolve()
    expect(fixture.calls).toEqual(['catalogue', 'watch:sample-folder'])
  } finally {
    NodePathService.destroyCurrent()
  }
})

it.each([
  ['retries a lost reload on the next healthy answer until it succeeds', 'outcome_unknown', 3],
  ['does not read again for a place that is gone', 'stale_resource', 1],
  ['does not read again after a refusal of the node', 'unauthorized', 1],
] as const)('%s', async (_name, code, reads) => {
  fixture.state = ref('offline')
  fixture.epoch = ref(0)
  fixture.calls = []
  fixture.failures = [new ChannelError(code), new ChannelError(code)]
  fixture.reported = []
  const catalogues = () => fixture.calls.filter((call) => call === 'catalogue').length
  const beat = async () => {
    ++fixture.epoch.value
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const service = NodePathService.getInstance()
  try {
    await service.ready('sample-registration')
    await beat()
    expect(catalogues()).toBe(0)
    fixture.state.value = 'connected'
    await beat()
    expect(catalogues()).toBe(1)
    await beat()
    await beat()
    expect(catalogues()).toBe(reads)
    // Once the panel has its data a healthy answer reads nothing.
    await beat()
    expect(catalogues()).toBe(reads)
    expect(fixture.calls.includes('watch:sample-folder')).toBe(reads === 3)
  } finally {
    NodePathService.destroyCurrent()
    Object.assign(fixture, { epoch: undefined, failures: [], reported: undefined })
  }
})

it.each(['pulls', 'history'])(
  'reports a failed %s read once without reloading the panel on every healthy answer',
  async (mode) => {
    const failure = new Error('Sample list is incomplete')
    fixture.state = ref('offline')
    fixture.epoch = ref(0)
    fixture.calls = []
    fixture.reported = []
    Object.assign(fixture, { mode, panelFailure: failure })
    const beat = async () => {
      ++fixture.epoch.value
      await nextTick()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    try {
      await NodePathService.getInstance().ready('sample-registration')
      fixture.state.value = 'connected'
      await beat()
      await beat()
      await beat()
      expect(fixture.calls).toEqual(['catalogue', 'watch:sample-folder', mode])
      expect(fixture.reported).toEqual([failure])
    } finally {
      NodePathService.destroyCurrent()
      Object.assign(fixture, { epoch: undefined, reported: undefined, mode: 'files' })
    }
  }
)
