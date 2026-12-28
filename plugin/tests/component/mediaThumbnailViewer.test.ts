import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import ShrinkPicturesModal from '@/components/ShrinkPicturesModal.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import * as dialogs from '@/commands/utilityDialogs'
import * as host from '@/modal/componentDialog'
import { buildFakeVault } from '../helpers/fakeVault'

it('opens media list entries as snapshots and leaves the ordinary file viewer editable', async () => {
  const path = 'sample.jpg'
  Object.assign(GlobalStore.getInstance(), { _app: buildFakeVault([{ path }]) })
  const open = vi
    .spyOn(host, 'openComponentDialog')
    .mockReturnValue({ ready: Promise.resolve(), close: vi.fn() })
  try {
    await dialogs.previewImage(path, [path])
    expect(open.mock.calls[0][1]).toMatchObject({ stacked: true, snapshot: true })
    await dialogs.previewImage(path)
    expect(open.mock.calls[1][1]?.snapshot).toBeFalsy()
  } finally {
    open.mockRestore()
  }
})

it('opens a thumbnail without toggling the selected picture', async () => {
  const path = 'Images/sample.jpg'
  const app = buildFakeVault([{ path }])
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const preview = vi.spyOn(dialogs, 'previewImage').mockResolvedValue()
  const wrapper = mount(ShrinkPicturesModal, {
    global: {
      stubs: { ObsidianModal: { template: '<div><slot /><slot name="footer" /></div>' } },
    },
  })
  try {
    const state = (wrapper.vm as any).$.setupState
    state.minimum = '0'
    state.toggle(path)
    await wrapper.vm.$nextTick()
    await wrapper.get('button[aria-label="Preview sample.jpg"]').trigger('click')
    expect(preview).toHaveBeenCalledWith(path, [path])
    expect(state.selected.map((item: { path: string }) => item.path)).toEqual([path])
  } finally {
    wrapper.unmount()
    preview.mockRestore()
  }
})
