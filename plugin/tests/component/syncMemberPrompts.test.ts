import { afterEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { HeldDelete } from '@abele/sync-sdk/core'
import TokenReviewPrompts from '@/components/sync/TokenReviewPrompts.vue'
import ConnectionWindow from '@/components/sync/ConnectionWindow.vue'
import HeldDeletesBlock from '@/components/sync/HeldDeletesBlock.vue'
import { tokenUi, type TokenUi } from '@/sync/tokenUi'
import { TokenSettingsPort } from '@/sync/tokenSettingsPort'
import { historyConnection } from '@/sync/tokenHistory'
import { tokenUiFixture } from '@/testing/tokenUiFixture'
import { useVault } from '../helpers/testEnv'

const held = [{ fileId: 'sample-file', path: 'Second/sample.md' }] as unknown as HeldDelete[]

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

it('asks about deletions held by a record that has no row of its own', async () => {
  const { ui, member } = setFixture()
  tokenUi.value = ui
  const view = mount(TokenReviewPrompts, {
    global: { stubs: { HeldDeletesModal: true, SettingsArrivedModal: true, TokenDialogs: true } },
  })
  try {
    const port = TokenSettingsPort.forConnection(ui, member)
    port.heldPrompt.asking.value = { key: 1, held }
    await flushPromises()
    const asked = view.findAllComponents({ name: 'HeldDeletesModal' })
    expect(asked).toHaveLength(1)
    expect(asked[0].props('port')).toBe(port)
  } finally {
    view.unmount()
  }
})

it('answers deletions held by a member from the connection window', async () => {
  const { ui, leader, member } = setFixture()
  let waiting = held
  const decideDeletes = vi.fn(async () => {
    waiting = []
    return { decided: 1, applied: true }
  })
  Object.assign(ui.runtimes.get(member)!, { heldDeletes: async () => waiting, decideDeletes })
  const view = mount(ConnectionWindow, {
    props: { ui, connectionId: leader },
    global: { stubs: { Modal: { template: '<div><slot /></div>' }, SelectiveSync: true } },
  })
  try {
    await flushPromises()
    const block = view.getComponent(HeldDeletesBlock)
    expect(block.props('held')).toEqual(held)
    const port = block.props('port') as TokenSettingsPort
    expect(port.connectionId).toBe(member)
    await port.decideDeletes('restore', ['sample-file'])
    await flushPromises()
    expect(decideDeletes).toHaveBeenCalledWith('restore', ['sample-file'])
    // Answered: nothing is left to press a second time.
    expect(view.findComponent(HeldDeletesBlock).exists()).toBe(false)
  } finally {
    view.unmount()
  }
})
