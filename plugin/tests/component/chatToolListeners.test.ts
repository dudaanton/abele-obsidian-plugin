/**
 * A script nobody switched reads as Off in a chat's tools, yet a listener the person approved for
 * it runs. The row says so, and choosing Off there stops it at once.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { Menu, setTooltip } from 'obsidian'
import { computed, ref, shallowRef } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import AiPermissions from '@/components/AiPermissions.vue'
import TreeItem from '@/components/obsidian/TreeItem.vue'
import { ChatService } from '@/ai/ChatService'
import { backgroundCommandEntries } from '@/automations/VaultBackgroundCommands'
import { useVault } from '../helpers/testEnv'

const { stopCommand } = vi.hoisted(() => ({ stopCommand: vi.fn(async () => {}) }))
vi.mock('@/automations/VaultBackgroundCommands', async () => {
  const { shallowRef } = await import('vue')
  return {
    backgroundCommandEntries: shallowRef([]),
    vaultBackgroundCommands: () => ({ stopCommand }),
  }
})
vi.mock('@/ai/tools', () => ({
  getToolRegistry: () =>
    ['Sample inbox', 'Sample report'].map((label) => ({
      name: 'script_' + label.toLowerCase().replace(' ', '-'),
      label,
      category: 'Scripts',
      description: label,
    })),
}))
vi.mock('obsidian', async (original) => ({
  ...(await original<typeof import('obsidian')>()),
  setTooltip: vi.fn(),
}))

type Entry = (typeof backgroundCommandEntries.value)[number]
const listener = (over: Partial<Entry> = {}, stopRequested = false): Entry => ({
  id: 'sample-listener',
  chat: 'sample-chat',
  cursor: 0,
  observedState: 'running',
  unread: 0,
  wakePaused: false,
  hasPending: false,
  policy: { wake: 'output' },
  command: {
    node: '',
    nodeIdentity: '',
    stream: '',
    path: 'Chats/sample.abchat',
    scriptTool: 'script_sample-inbox',
    stopRequested,
  },
  listener: {
    script: 'Scripts/sample-inbox.js',
    revision: 'sample',
    params: {},
    device: 'desktop',
    autoStart: true,
    pages: [],
    recent: [],
  },
  ...over,
})

const RUNNING = 'Its listener is running in this chat. Off stops it.'
let shown: ReturnType<typeof vi.spyOn>
let modes: ReturnType<typeof ref<Record<string, string>>>
function open(entries: Entry[]) {
  backgroundCommandEntries.value = entries
  modes = ref<Record<string, string>>({})
  const session = {
    delegationParentId: 'sample-chat',
    agent: ref(null),
    toolModes: computed({ get: () => modes.value, set: (value) => (modes.value = value) }),
    overrides: { value: {} },
    isOverridden: () => false,
  }
  vi.spyOn(ChatService, 'getInstance').mockReturnValue({
    activeSession: shallowRef(session),
  } as never)
  return mount(AiPermissions)
}
const row = (view: ReturnType<typeof open>, name: string) =>
  view.findAllComponents(TreeItem).find((item) => item.props('text') === name)!
const said = (view: ReturnType<typeof open>, name: string) =>
  row(view, name).findAll('.abele-tree-item__end [data-icon="ear"]').length === 1
async function expand(view: ReturnType<typeof open>) {
  await row(view, 'Scripts').get('.tree-item-self').trigger('click')
}
async function choose(view: ReturnType<typeof open>, name: string, mode: string) {
  await row(view, name).get('.abele-tree-item__end button').trigger('click')
  const menu = shown.mock.contexts.at(-1) as unknown as Menu
  menu.items.find((item) => item.title === mode)!.handler!()
  await flushPromises()
  return menu.items.map((item) => item.title)
}

beforeEach(() => {
  useVault([])
  stopCommand.mockClear()
  shown = vi.spyOn(Menu.prototype, 'showAtMouseEvent')
})
afterEach(() => {
  backgroundCommandEntries.value = []
  vi.restoreAllMocks()
})

it('shows that the listener of a script nobody switched is running, on its row only', async () => {
  const view = open([listener()])
  await expand(view)
  expect(said(view, 'Sample inbox')).toBe(true)
  expect(said(view, 'Sample report')).toBe(false)
  expect(vi.mocked(setTooltip).mock.calls.some(([, text]) => text === RUNNING)).toBe(true)
  expect(row(view, 'Sample inbox').classes()).not.toContain('abele-chat-tools__tool_off')
  expect(row(view, 'Sample report').classes()).toContain('abele-chat-tools__tool_off')
  view.unmount()
})

it.each([
  ['stopped', listener({ observedState: 'paused' }, true)],
  ['given up', listener({ observedState: 'listener_attention' })],
  ['suspended', listener({ observedState: 'paused' })],
  ['of another chat', listener({ chat: 'other-chat' })],
])('shows nothing for a listener that is %s', async (_name, entry) => {
  const view = open([entry])
  await expand(view)
  expect(said(view, 'Sample inbox')).toBe(false)
  view.unmount()
})

it.each(['Sample inbox', 'Scripts'])('stops the listener when %s is set to Off', async (name) => {
  const view = open([listener(), listener({ id: 'other', chat: 'other-chat' })])
  await expand(view)
  const titles = await choose(view, name, 'Off')
  expect(titles.includes(RUNNING)).toBe(name === 'Sample inbox')
  expect(modes.value!['script_sample-inbox']).toBe('off')
  expect(stopCommand).toHaveBeenCalledExactlyOnceWith('sample-chat', 'sample-listener')
  view.unmount()
})

it('leaves the listener running for any other choice and for another script', async () => {
  const view = open([listener()])
  await expand(view)
  await choose(view, 'Sample inbox', 'Ask first')
  await choose(view, 'Sample report', 'Off')
  expect(stopCommand).not.toHaveBeenCalled()
  expect(said(view, 'Sample inbox')).toBe(true)
  view.unmount()
})
