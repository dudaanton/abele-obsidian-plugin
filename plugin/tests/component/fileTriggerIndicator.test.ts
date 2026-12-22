import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { fileTriggerEntries } from '@/automations/VaultFileTriggers'
import FileTriggerIndicator from '@/components/FileTriggerIndicator.vue'
import Modal from '@/components/obsidian/Modal.vue'

vi.mock('@/automations/VaultFileTriggers', async () => {
  const { shallowRef } = await import('vue')
  return { fileTriggerEntries: shallowRef([]) }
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
