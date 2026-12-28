import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import ShrinkPicturesModal from '@/components/ShrinkPicturesModal.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { buildFakeVault } from '../helpers/fakeVault'

it('indexes pictures by size, filters by folder and selects only matching pictures without reading them', async () => {
  const app = buildFakeVault([
    { path: 'Images/one.jpg', content: 'a'.repeat(100) },
    { path: 'Images/two.png', content: 'b'.repeat(200) },
    { path: 'Elsewhere/three.webp', content: 'c'.repeat(300) },
    { path: 'Images/sample.gif', content: 'd'.repeat(400) },
  ])
  const read = vi.spyOn(app.vault.adapter, 'readBinary')
  ;(GlobalStore.getInstance() as any)._app = app
  const wrapper = mount(ShrinkPicturesModal, {
    shallow: true,
    global: {
      stubs: { ObsidianModal: { template: '<div><slot /><slot name="footer" /></div>' } },
    },
  })
  try {
    expect(wrapper.findComponent({ name: 'ShrinkPictureFilters' }).exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'KeptPictureOriginals' }).exists()).toBe(true)
    const state = (wrapper.vm as any).$.setupState
    expect(state.hiddenBySize).toBe(true)
    state.minimum = '0'
    await wrapper.vm.$nextTick()
    expect(state.matches.map((item: { path: string }) => item.path)).toEqual([
      'Elsewhere/three.webp',
      'Images/two.png',
      'Images/one.jpg',
    ])
    state.folder = 'Images'
    await wrapper.vm.$nextTick()
    state.selectAll()
    expect(state.selected.map((item: { path: string }) => item.path)).toEqual([
      'Images/two.png',
      'Images/one.jpg',
    ])
    expect(read).not.toHaveBeenCalled()
  } finally {
    wrapper.unmount()
  }
})
