/**
 * An answer or a stop the node refused is told under the cards in the interface language, while
 * the original words stay in its details and still decide what the line offers to do.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import NodeDelegations from '@/components/NodeDelegations.vue'
import NodeManagerRunCard from '@/components/NodeManagerRunCard.vue'
import NodeErrorLine from '@/components/nodeWork/NodeErrorLine.vue'
import StateLine from '@/components/obsidian/StateLine.vue'
import { nodeManagerFixture } from '@/testing/nodeManagerFixture'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { catalogs } from '@/i18n/catalogs'
import { t } from '@/i18n'
import { initializeLocale } from '../helpers/i18n'

const state = vi.hoisted(() => ({ connection: undefined as unknown }))
vi.mock('@/node/NodeService', () => ({
  NodeService: {
    peekConnection: () => undefined,
    getInstance: () => ({
      nodes: { value: [{ id: 'sample-node', label: 'Sample node' }] },
      connection: () => state.connection,
    }),
  },
}))

beforeEach(() => initializeLocale('de'))
afterEach(() => initializeLocale('en'))

const german = catalogs.de as Record<string, string>

async function refused(error: unknown) {
  state.connection = {
    state: ref('connected'),
    delegationCards: ref({}),
    managerCards: ref({ 'sample-chat': [nodeManagerFixture('running')] }),
    refreshDelegations: async () => {},
    manager: {
      mutate: async () => {
        throw error
      },
    },
  }
  const view = mount(NodeDelegations, { props: { parentId: 'sample-chat' } })
  view.getComponent(NodeManagerRunCard).vm.$emit('cancel')
  await flushPromises()
  const line = view
    .findAllComponents(NodeErrorLine)
    .find((item) => item.props('registrationId') === 'sample-node' && item.props('error'))!
  return { view, line, shown: line.getComponent(StateLine) }
}

it.each([
  [
    'a stored sentence',
    new Error('Node connection closed'),
    () => german['screens.said.nodeClosed'],
  ],
  [
    'a run of another chat',
    new Error('Run does not belong to this parent chat'),
    () => german['screens.said.runOfAnotherChat'],
  ],
  [
    'an error that carries its own translation',
    new UiError(uiMessage('streamBError.65aab2aa1d', { v0: 'Sample' })),
    () => t('streamBError.65aab2aa1d', { v0: 'Sample' }),
  ],
])('says %s in the interface language', async (_name, error, words) => {
  const { view, line, shown } = await refused(error)
  expect(shown.props('text')).toBe(words())
  expect(shown.props('text')).not.toBe(error.message)
  expect(line.props('error')).toBe(error.message)
  view.unmount()
})

it('still explains a bare node code and offers what helps', async () => {
  const { view, shown } = await refused(new Error('unauthorized'))
  expect(shown.props('text')).toBe(t('node.error.access'))
  expect(shown.props('action')).toBe(t('node.action.settings'))
  view.unmount()
})
