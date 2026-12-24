import { expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ConnectionWindow from '@/components/sync/ConnectionWindow.vue'
import NotSyncedBlock from '@/components/sync/NotSyncedBlock.vue'
import { connectionLine, connectionTone } from '@/sync/connectionLine'
import { tokenStatus } from '@/sync/tokenStatus'
import type { TokenUi } from '@/sync/tokenUi'
import type { NotSyncedItem } from '@/sync/notSynced'
import { tokenUiFixture } from '@/testing/tokenUiFixture'
import { useVault } from '../helpers/testEnv'

const missed = (path: string): NotSyncedItem => ({
  path,
  kind: 'too-large',
  direction: 'out',
  since: '',
  fact: '',
})

/** A connection whose items sync in `items`; the row's own record runs only when it is one. */
function fixture(own: boolean): { ui: TokenUi; row: string; a: string; b: string } {
  useVault([])
  const ui = tokenUiFixture()
  const [row, second, third] = ui.rows.value.map((one) => one.id)
  const [a, b] = own ? [row, second] : [second, third]
  ui.itemSets.store.create(
    row,
    'Sample set',
    [
      { id: 'first', kind: 'folder', scopeId: 'first', path: 'First' },
      { id: 'second', kind: 'folder', scopeId: 'second', path: 'Second' },
    ],
    { first: a, second: b }
  )
  for (const id of [row, a, b]) ui.registry.setStatus(id, 'idle')
  ui.activity.value = {}
  ui.refresh()
  return { ui, row, a, b }
}
const rowOf = (ui: TokenUi, id: string) => ui.rows.value.find((one) => one.id === id)!

it('says when the items synced, not the record that no longer runs', () => {
  const { ui, row, a, b } = fixture(false)
  // Left over from before this device was limited to some folders.
  ui.publish(row, { lastSync: 1000 })
  ui.publish(a, { lastSync: 9000 })
  expect(connectionLine(rowOf(ui, row), ui.connectionActivity(row))).toBe('Not synced yet')
  ui.publish(b, { lastSync: 5000 })
  // The oldest: everything the connection holds was in step then.
  expect(ui.connectionActivity(row)?.lastSync).toBe(5000)
  expect(connectionLine(rowOf(ui, row), ui.connectionActivity(row))).toMatch(/^Synced /)
  expect(connectionTone(rowOf(ui, row), ui.connectionActivity(row))).toBe('green')
  ui.rows.value = [rowOf(ui, row)]
  expect(tokenStatus(ui).lastSyncAt).toBe(new Date(5000).toISOString())
})

it('leaves a paused item out of the last sync while another still runs', () => {
  const { ui, row, a, b } = fixture(true)
  ui.publish(a, { lastSync: 9000 })
  ui.publish(b, { lastSync: 1000 })
  ui.itemSets.store.pause(row, 'second', true)
  expect(ui.connectionActivity(row)?.lastSync).toBe(9000)
  ui.itemSets.store.pause(row, 'first', true)
  expect(ui.connectionActivity(row)?.lastSync).toBe(1000)
})

it('lists what every item could not sync and retries each file where it belongs', async () => {
  const { ui, row, a, b } = fixture(true)
  ui.publish(a, { notSynced: [missed('First/one.bin')], conflicts: ['First/copy.md'] })
  ui.publish(b, { notSynced: [missed('Second/two.bin')], conflicts: ['Second/copy.md'] })
  const retryA = vi.fn(async () => {})
  const retryB = vi.fn(async () => {})
  Object.assign(ui.runtimes.get(a)!, { retryNotSynced: retryA })
  Object.assign(ui.runtimes.get(b)!, { retryNotSynced: retryB })
  const view = mount(ConnectionWindow, {
    props: { ui, connectionId: row },
    global: { stubs: { Modal: { template: '<div><slot /></div>' }, SelectiveSync: true } },
  })
  try {
    await flushPromises()
    expect(view.text()).toContain('First/copy.md')
    expect(view.text()).toContain('Second/copy.md')
    const block = view.getComponent(NotSyncedBlock)
    expect(block.props('items').map((one: NotSyncedItem) => one.path)).toEqual([
      'First/one.bin',
      'Second/two.bin',
    ])
    block.vm.$emit('retry', ['First/one.bin', 'Second/two.bin'])
    await flushPromises()
    expect(retryA).toHaveBeenCalledExactlyOnceWith(['First/one.bin'])
    expect(retryB).toHaveBeenCalledExactlyOnceWith(['Second/two.bin'])
  } finally {
    view.unmount()
  }
})

it('keeps the activity of a connection with one record exactly as published', () => {
  const ui = tokenUiFixture()
  const id = ui.rows.value[0].id
  expect(ui.connectionActivity(id)).toBe(ui.activity.value[id])
})

it('leaves out what a record that no longer syncs had listed, and retries through the item', async () => {
  const { ui, row, a, b } = fixture(false)
  // Left over from before this device was limited to some folders.
  ui.publish(row, {
    notSynced: [missed('First/one.bin'), missed('Elsewhere/old.bin')],
    refused: [{ path: 'Elsewhere/old.md', reason: 'Sample refusal' }],
    conflicts: ['Elsewhere/copy.md'],
    notSyncedError: true,
    pending: 7,
    transfer: { stage: 'Uploading', completed: 1, total: 9 } as never,
    completed: 1,
    total: 9,
  })
  ui.registry.setStatus(row, 'error')
  ui.publish(a, { lastSync: 9000 })
  ui.publish(b, { lastSync: 9000 })
  const shown = ui.connectionActivity(row)
  expect(shown?.error).toBeUndefined()
  expect(shown?.notSynced ?? []).toEqual([])
  expect(shown?.refused ?? []).toEqual([])
  expect(shown?.conflicts).toEqual([])
  expect(connectionTone(rowOf(ui, row), shown)).toBe('green')
  ui.rows.value = [rowOf(ui, row)]
  expect(tokenStatus(ui)).toMatchObject({ state: 'idle', pending: 0, notSyncedError: false })

  ui.publish(a, { notSynced: [missed('First/one.bin')] })
  const retry = vi.fn(async () => {})
  Object.assign(ui.runtimes.get(a)!, { retryNotSynced: retry })
  ui.runtimes.delete(row)
  const view = mount(ConnectionWindow, {
    props: { ui, connectionId: row },
    global: { stubs: { Modal: { template: '<div><slot /></div>' }, SelectiveSync: true } },
  })
  try {
    await flushPromises()
    view.getComponent(NotSyncedBlock).vm.$emit('retry', ['First/one.bin'])
    await flushPromises()
    expect(retry).toHaveBeenCalledExactlyOnceWith(['First/one.bin'])
  } finally {
    view.unmount()
  }
})

it('joins the lists of the items again only when one of them changed', () => {
  const { ui, row, a, b } = fixture(true)
  const refused = (path: string) => [{ path, reason: 'Sample refusal' }]
  ui.publish(a, { notSynced: [missed('First/one.bin')], refused: refused('First/one.md') })
  ui.publish(b, {
    notSynced: [missed('Second/two.bin')],
    refused: refused('Second/two.md'),
    conflicts: ['Second/copy.md'],
  })
  const before = ui.connectionActivity(row)!
  ui.publish(a, { completed: 1, total: 9 })
  const read = vi.spyOn(ui.itemSets.store, 'get')
  const tick = ui.connectionActivity(row)!
  expect(read).toHaveBeenCalledOnce()
  expect(tick.completed).toBe(1)
  expect(tick.notSynced).toBe(before.notSynced)
  expect(tick.refused).toBe(before.refused)
  expect(tick.conflicts).toBe(before.conflicts)
  ui.publish(b, { notSynced: [missed('Second/three.bin')] })
  const after = ui.connectionActivity(row)!
  expect(after.notSynced?.map((one) => one.path)).toEqual(['First/one.bin', 'Second/three.bin'])
  expect(after.refused).toBe(before.refused)
})
