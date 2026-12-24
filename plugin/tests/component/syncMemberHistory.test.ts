import { afterEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import DeletedFilesModal from '@/components/sync/DeletedFilesModal.vue'
import RestoreSince from '@/components/sync/RestoreSince.vue'
import ConfirmModal from '@/components/obsidian/ConfirmModal.vue'
import EntryRow from '@/components/obsidian/EntryRow.vue'
import { tokenUi, type TokenUi } from '@/sync/tokenUi'
import { historyConnection, tokenHistory } from '@/sync/tokenHistory'
import { tokenUiFixture } from '@/testing/tokenUiFixture'
import { useVault } from '../helpers/testEnv'

/** One visible connection whose set also holds a record with no row of its own. */
function setFixture(): { ui: TokenUi; leader: string; member: string } {
  useVault([])
  const ui = tokenUiFixture()
  const [leader, member] = ui.rows.value.map((row) => row.id)
  ui.questions.value = []
  ui.itemSets.store.create(
    leader,
    'Sample set',
    [
      { id: 'first', kind: 'folder', scopeId: 'first', path: 'First' },
      { id: 'second', kind: 'folder', scopeId: 'second', path: 'Second' },
    ],
    { first: leader, second: member }
  )
  ui.refresh()
  expect(ui.rows.value.some((row) => row.id === member)).toBe(false)
  return { ui, leader, member }
}

afterEach(() => {
  tokenUi.value = null
  historyConnection.value = null
})

/** A server's trash for one item: it lists and restores only what is its own. */
function trashClient(ids: string[]) {
  const applied = (id: string) => ({ status: 'applied', file_id: id, path: `Sample/${id}.md` })
  return {
    trash: vi.fn(async () =>
      ids.map((id) => ({
        file_id: id,
        path: `Sample/${id}.md`,
        kind: 'note',
        deleted_at: new Date(Date.now() - 60_000).toISOString(),
        last_version_id: `v-${id}`,
        size: 10,
      }))
    ),
    restoreDeleted: vi.fn(async (id: string, _key: string) => applied(id)),
    restoreDeletedMany: vi.fn(async (wanted: string[], _key: string) => wanted.map(applied)),
  }
}

it('lists the trash of every running record and restores each file through its own', async () => {
  const { ui, leader, member } = setFixture()
  tokenUi.value = ui
  historyConnection.value = leader
  const one = trashClient(['a1', 'both'])
  const two = trashClient(['both', 'b1', 'b2'])
  const syncOne = vi.fn(async () => {})
  const syncTwo = vi.fn(async () => {})
  Object.assign(ui.runtimes.get(leader)!, { historyClient: one, sync: syncOne })
  Object.assign(ui.runtimes.get(member)!, { historyClient: two, sync: syncTwo })
  const view = mount(DeletedFilesModal, {
    global: { stubs: { ObsidianModal: { template: '<div><slot /></div>' }, Dropdown: true } },
  })
  try {
    await flushPromises()
    const paths = () => view.findAllComponents(EntryRow).map((row) => row.attributes('data-path'))
    expect(paths().sort()).toEqual([
      'Sample/a1.md',
      'Sample/b1.md',
      'Sample/b2.md',
      'Sample/both.md',
    ])
    const row = view
      .findAllComponents(EntryRow)
      .find((entry) => entry.attributes('data-path') === 'Sample/b1.md')!
    await row.get('button').trigger('click')
    await flushPromises()
    expect(two.restoreDeleted).toHaveBeenCalledWith('b1', expect.any(String))
    expect(one.restoreDeleted).not.toHaveBeenCalled()
    expect(syncTwo).toHaveBeenCalledOnce()
    expect(syncOne).not.toHaveBeenCalled()

    const since = view.getComponent(RestoreSince)
    await since.findAll('button').at(-1)!.trigger('click')
    since.getComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()
    expect(one.restoreDeletedMany.mock.calls.map(([ids]) => ids)).toEqual([['a1', 'both']])
    expect(two.restoreDeletedMany.mock.calls.map(([ids]) => ids)).toEqual([['b2']])
    // One key must never stand for two different requests.
    expect(one.restoreDeletedMany.mock.calls[0][1]).not.toBe(
      two.restoreDeletedMany.mock.calls[0][1]
    )
    expect(paths()).toEqual([])
  } finally {
    view.unmount()
  }
})

it('reaches the trash of a connection whose own record never runs', () => {
  const { ui, leader, member } = setFixture()
  tokenUi.value = ui
  ui.runtimes.delete(leader)
  const client = trashClient([])
  Object.assign(ui.runtimes.get(member)!, { historyClient: client })
  historyConnection.value = leader
  expect(tokenHistory().client()).toBe(client)
  historyConnection.value = member
  ui.registry.setStatus(member, 'idle')
  expect(tokenHistory().client()).toBe(client)
  expect(tokenHistory().status.value.state).toBe('idle')
})

it('forgets a disconnected connection and opens the trash of one that is left', () => {
  const { ui, leader, member } = setFixture()
  tokenUi.value = ui
  const client = trashClient([])
  Object.assign(ui.runtimes.get(leader)!, { historyClient: client })
  historyConnection.value = 'disconnected-connection'
  expect(tokenHistory().client()).toBe(client)
  // Asked for by name but not running: another connection's trash would be the wrong answer.
  const third = ui.rows.value.find((row) => row.id !== leader && row.id !== member)!.id
  historyConnection.value = third
  expect(tokenHistory().client()).toBeNull()
})
