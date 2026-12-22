import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { fileTriggerEntries } from '@/automations/VaultFileTriggers'
import { backgroundCommandEntries } from '@/automations/VaultBackgroundCommands'
import FileTriggerIndicator from '@/components/FileTriggerIndicator.vue'
import Modal from '@/components/obsidian/Modal.vue'

vi.mock('@/automations/VaultFileTriggers', async () => {
  const { shallowRef } = await import('vue')
  return { fileTriggerEntries: shallowRef([]) }
})

const { stopCommand } = vi.hoisted(() => ({ stopCommand: vi.fn(async () => {}) }))
vi.mock('@/automations/VaultBackgroundCommands', async () => {
  const { shallowRef } = await import('vue')
  return {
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
    expect(wrapper.get(indicator).attributes('aria-label')).toBe('File triggers (1)')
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
        command: { node: 'node', nodeIdentity: 'sample-node', stream: 'stream', path: chat },
      },
    ]
    await nextTick()
    const icon = wrapper.get('.abele-file-trigger-indicator .clickable-icon')
    expect(icon.attributes('aria-label')).toBe('1 in the background · File triggers (1)')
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
