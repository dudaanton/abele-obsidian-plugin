import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { fileTriggerEntries } from '@/automations/VaultFileTriggers'
import { backgroundCommandEntries } from '@/automations/VaultBackgroundCommands'
import FileTriggerIndicator from '@/components/FileTriggerIndicator.vue'
import Icon from '@/components/obsidian/Icon.vue'
import Modal from '@/components/obsidian/Modal.vue'

vi.mock('@/automations/VaultFileTriggers', async () => {
  const { shallowRef } = await import('vue')
  return { fileTriggerEntries: shallowRef([]) }
})

const { stopCommand } = vi.hoisted(() => ({ stopCommand: vi.fn(async () => {}) }))
vi.mock('@/automations/VaultBackgroundCommands', async (importOriginal) => {
  const { shallowRef } = await import('vue')
  const { isBackgroundTaskActive, isBackgroundTaskStopped } =
    await importOriginal<typeof import('@/automations/VaultBackgroundCommands')>()
  return {
    isBackgroundTaskActive,
    isBackgroundTaskStopped,
    backgroundCommandEntries: shallowRef([]),
    vaultBackgroundCommands: () => ({ stopCommand }),
  }
})

it('shows a positive count and keeps the open list after the final trigger is removed', async () => {
  const chat = 'Chats/sample.abchat'
  const wrapper = mount(FileTriggerIndicator, {
    props: { chat },
    global: { stubs: { Modal: { template: '<div><slot /></div>' } } },
  })
  const indicator = '.abele-file-trigger-indicator .clickable-icon'

  try {
    expect(wrapper.find(indicator).exists()).toBe(false)
    fileTriggerEntries.value = [{ id: 'sample', chat, paths: ['sample.md'], createdAt: 0 }]
    await nextTick()
    expect(wrapper.get(indicator).attributes('aria-label')).toBe('Running: sample.md')
    await wrapper.get(indicator).trigger('click')
    expect(wrapper.getComponent(Modal).text()).toContain('sample.md')

    fileTriggerEntries.value = []
    await nextTick()
    expect(wrapper.find(indicator).exists()).toBe(false)
    expect(wrapper.getComponent(Modal).text()).toContain('No file triggers')

    wrapper.getComponent(Modal).vm.$emit('close')
    await nextTick()
    expect(wrapper.findComponent(Modal).exists()).toBe(false)
  } finally {
    wrapper.unmount()
    fileTriggerEntries.value = []
  }
})

it('counts file watches and commands together and stops the selected task', async () => {
  const chat = 'Chats/sample.abchat'
  const wrapper = mount(FileTriggerIndicator, {
    props: { chat },
    global: { stubs: { Modal: { template: '<div><slot /></div>' } } },
  })
  try {
    fileTriggerEntries.value = [{ id: 'watch', chat, paths: ['sample.md'], createdAt: 0 }]
    backgroundCommandEntries.value = [
      {
        id: 'job',
        chat: 'owner',
        cursor: 15,
        observedState: 'running',
        unread: 0,
        wakePaused: false,
        hasPending: false,
        policy: { wake: 'completion' },
        command: {
          node: 'node',
          nodeIdentity: 'sample-node',
          stream: 'stream',
          path: chat,
          title: 'Sample command',
        },
      },
    ]
    await nextTick()
    const icon = wrapper.get('.abele-file-trigger-indicator .clickable-icon')
    expect(icon.attributes('aria-label')).toBe('Running: Sample command, sample.md')
    expect(icon.text()).toBe('2')
    await icon.trigger('click')
    await wrapper.get('[aria-label="Stop this task"]').trigger('click')
    expect(stopCommand).toHaveBeenCalledExactlyOnceWith('owner', 'job')
  } finally {
    wrapper.unmount()
    fileTriggerEntries.value = []
    backgroundCommandEntries.value = []
  }
})

it('keeps task timing and unread count separate from the node name', async () => {
  const chat = 'Chats/sample.abchat'
  const wrapper = mount(FileTriggerIndicator, {
    props: { chat },
    global: { stubs: { Modal: { template: '<div><slot /></div>' } } },
  })
  try {
    backgroundCommandEntries.value = [
      {
        id: 'job',
        chat: 'owner',
        cursor: 15,
        observedState: 'running',
        unread: 2,
        wakePaused: false,
        hasPending: false,
        createdAt: Date.now() - 15000,
        policy: { wake: 'completion' },
        command: {
          node: 'node',
          nodeLabel: 'Sample node with a long display name',
          nodeIdentity: 'sample-node',
          stream: 'stream',
          path: chat,
        },
      },
    ]
    await nextTick()
    await wrapper.get('.abele-file-trigger-indicator .clickable-icon').trigger('click')
    const metadata = wrapper.get('.abele-background-meta')
    const node = metadata.get('[title="Sample node with a long display name"]')
    expect(node.text()).toContain('Sample node with a long display name')
    expect(node.text()).not.toContain('unread')
    expect(metadata.text()).toContain('15 s')
    expect(metadata.text()).toContain('2 unread')
  } finally {
    wrapper.unmount()
    backgroundCommandEntries.value = []
  }
})

it.each([
  ['running', 'Listening'],
  ['listener_offline', 'Offline · retrying'],
  ['listener_conflict', 'Waiting for another device'],
  ['listener_attention', 'Needs attention'],
  ['listener_full', 'Queue full'],
  ['paused', 'Paused'],
])('shows the listener state %s and controls', async (state, label) => {
  const chat = 'Chats/sample.abchat'
  backgroundCommandEntries.value = [
    {
      id: 'sample',
      chat: 'owner',
      cursor: 0,
      observedState: state,
      listener: {
        script: 'sample.js',
        revision: 'one',
        params: {},
        device: 'desktop',
        pages: [],
        recent: [],
        autoStart: true,
        lastPoll: 12345,
      },
      pendingCount: 3,
      unread: 2,
      hasPending: true,
      wakePaused: false,
      policy: { wake: 'output' },
      command: {
        node: '',
        nodeIdentity: '',
        stream: '',
        path: chat,
        stopRequested: state === 'paused',
      },
    },
  ]
  const wrapper = mount(FileTriggerIndicator, {
    props: { chat },
    global: { stubs: { Modal: { template: '<div><slot /></div>' } } },
  })
  try {
    await wrapper.get('.clickable-icon').trigger('click')
    expect(wrapper.text()).toContain(label)
    expect(wrapper.text()).toContain('3 pending')
    backgroundCommandEntries.value = [{ ...backgroundCommandEntries.value[0], pendingCount: 0 }]
    await nextTick()
    expect(wrapper.text()).not.toContain('0 pending')
    expect(wrapper.text()).toContain('Last poll')
    expect(wrapper.text()).toContain('Start with Obsidian')
    expect(
      wrapper.find('[aria-label="' + (state === 'paused' ? 'Start' : 'Stop') + '"]').exists()
    ).toBe(true)
  } finally {
    wrapper.unmount()
    backgroundCommandEntries.value = []
  }
})

it('groups paused watches separately and keeps their resume action', async () => {
  const chat = 'Chats/sample.abchat'
  fileTriggerEntries.value = [
    { id: 'active', chat, paths: ['active.md'], createdAt: 0 },
    { id: 'paused', chat, paths: ['paused.md'], createdAt: 0, paused: true },
  ]
  const wrapper = mount(FileTriggerIndicator, {
    props: { chat },
    global: { stubs: { Modal: { template: '<div><slot /></div>' } } },
  })
  try {
    expect(
      wrapper
        .findAll('.abele-file-trigger-indicator .clickable-icon')
        .map((icon) => [icon.attributes('aria-label'), icon.text()])
    ).toEqual([
      ['Running: active.md', '1'],
      ['Paused: paused.md. Open to start it again', '1'],
    ])
    expect(wrapper.findAllComponents(Icon).map((icon) => icon.props('icon'))).toEqual([
      'circle-play',
      'circle-pause',
    ])
    await wrapper.get('[aria-label="Paused: paused.md. Open to start it again"]').trigger('click')
    expect(wrapper.getComponent(Modal).text()).toContain('Paused')
    expect(wrapper.get('[aria-label="Start"]').exists()).toBe(true)
  } finally {
    wrapper.unmount()
    fileTriggerEntries.value = []
  }
})

it('shows finished unread output without a count and hides finished read output', async () => {
  const chat = 'Chats/sample.abchat'
  const wrapper = mount(FileTriggerIndicator, { props: { chat } })
  try {
    backgroundCommandEntries.value = [
      {
        id: 'export',
        chat,
        cursor: 0,
        terminal: { kind: 'exit', code: 0 },
        unread: 1,
        wakePaused: false,
        hasPending: false,
        policy: { wake: 'completion' },
        command: { node: '', nodeIdentity: '', stream: '', path: chat, title: 'Sample export' },
      },
    ]
    await nextTick()
    expect(wrapper.get('button').attributes('aria-label')).toBe('Finished: Sample export')
    expect(wrapper.get('button').text()).toBe('')
    expect(wrapper.getComponent(Icon).props('icon')).toBe('circle-check')
    backgroundCommandEntries.value = [{ ...backgroundCommandEntries.value[0], unread: 0 }]
    await nextTick()
    expect(wrapper.find('button').exists()).toBe(false)
  } finally {
    wrapper.unmount()
    backgroundCommandEntries.value = []
  }
})

it('shortens long paths and names only the first two watches', () => {
  const chat = 'Chats/sample.abchat'
  fileTriggerEntries.value = [
    { id: 'long', chat, paths: ['folder/'.repeat(20) + 'sample.md'], createdAt: 0 },
    { id: 'second', chat, paths: ['second.md'], createdAt: 0 },
    { id: 'third', chat, paths: ['third.md'], createdAt: 0 },
  ]
  const wrapper = mount(FileTriggerIndicator, { props: { chat } })
  try {
    const label = wrapper.get('button').attributes('aria-label')
    expect(label).toMatch(/^Running: .*sample\.md, second\.md and 1 more$/)
    expect(label.length).toBeLessThan(110)
    expect(wrapper.get('button').text()).toBe('3')
  } finally {
    wrapper.unmount()
    fileTriggerEntries.value = []
  }
})
