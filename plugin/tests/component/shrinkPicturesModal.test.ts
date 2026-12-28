import { mount } from '@vue/test-utils'
import { Notice } from 'obsidian'
import { expect, it, vi } from 'vitest'
import ShrinkPicturesModal from '@/components/ShrinkPicturesModal.vue'
import KeptPictureOriginals from '@/components/KeptPictureOriginals.vue'
import { newOriginalsFolder, shrinkOriginals } from '@/media/shrinkOriginals'
import * as pictureBatch from '@/media/shrinkVaultPictures'
import { GlobalStore } from '@/stores/GlobalStore'
import { buildFakeVault } from '../helpers/fakeVault'
import { pictureRun } from '@/media/pictureRun'
import type { App } from 'obsidian'

it('posts one storage result notice for a closed dialog and retains the recovery path', async () => {
  const app = buildFakeVault([{ path: 'sample.jpg' }]) as unknown as App
  const recoveryPath = '.trash/sample-run/sample.jpg'
  const run = vi.spyOn(pictureBatch, 'shrinkVaultPictures').mockResolvedValue({
    finish: 'storage',
    recoveryPath,
  })
  const notices = (Notice as unknown as { shown: string[] }).shown
  const start = notices.length
  try {
    const batch = pictureRun(app.vault)
    await batch.start(app, [{ path: 'sample.jpg', kind: 'jpeg', size: 10, mtime: 1 }], {
      largest: 320,
      mobile: false,
      keep: false,
    })
    expect(batch.state).toMatchObject({ phase: 'result', finish: 'storage', recoveryPath })
    expect(notices.slice(start)).toEqual([
      'Pictures shrunk: 0 · Saved 0 B\nShrinking stopped. Check that the vault is available and has free space.',
    ])
  } finally {
    run.mockRestore()
  }
})

it('keeps processing across dismissal and reopens on progress and then the result', async () => {
  const path = 'Images/sample.jpg'
  const app = buildFakeVault([{ path, content: 'sample picture' }])
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const write = Promise.withResolvers<void>()
  const notices = (Notice as unknown as { shown: string[] }).shown
  const firstNotice = notices.length
  const run = vi
    .spyOn(pictureBatch, 'shrinkVaultPictures')
    .mockImplementation(async (_app, items, options, report) => {
      await write.promise
      expect(options.stopped()).toBe(false)
      expect(options.cancelled?.()).toBe(false)
      report(items[0], { saved: 7 })
      return { finish: 'complete', recoveryPath: undefined }
    })
  const open = () =>
    mount(ShrinkPicturesModal, {
      shallow: true,
      global: {
        stubs: { ObsidianModal: { template: '<div><slot /><slot name="footer" /></div>' } },
      },
    })
  let view = open()
  try {
    const state = (view.vm as any).$.setupState
    state.minimum = '0'
    state.toggle(path)
    state.phase = 'confirm'
    const pending = state.run()
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
    view.unmount()
    view = open()
    expect((view.vm as any).$.setupState.phase).toBe('running')
    view.unmount()
    write.resolve()
    await pending
    expect(notices.slice(firstNotice)).toEqual(['Pictures shrunk: 1 · Saved 7 B'])
    view = open()
    expect(view.get('[role="status"]').text()).toBe('Pictures shrunk: 1 · Saved 7 B')
  } finally {
    write.resolve()
    view.unmount()
    run.mockRestore()
  }
})

it('shows the result before the originals and starts a fresh batch from Back to pictures', async () => {
  const paths = ['Images/sample-one.jpg', 'Images/sample-two.jpg']
  const app = buildFakeVault(paths.map((path) => ({ path, content: 'sample picture' })))
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const run = vi
    .spyOn(pictureBatch, 'shrinkVaultPictures')
    .mockImplementation(async (_app, items, options, report) => {
      expect(options.stopped()).toBe(false)
      for (const item of items) report(item, { saved: 7 })
      return { finish: 'complete', recoveryPath: undefined }
    })
  const view = mount(ShrinkPicturesModal, {
    shallow: true,
    global: {
      stubs: { ObsidianModal: { template: '<div><slot /><slot name="footer" /></div>' } },
    },
  })
  try {
    const state = (view.vm as any).$.setupState
    state.minimum = '0'
    state.folder = 'Images'
    state.toggle(paths[0])
    state.phase = 'confirm'
    await state.run()
    await view.vm.$nextTick()
    expect(view.get('.abele-shrink-pictures').element.firstElementChild?.getAttribute('role')).toBe(
      'status'
    )
    const back = view
      .findAllComponents({ name: 'Button' })
      .find((button) => button.props('text') === 'Back to pictures')
    expect(back).toBeDefined()
    state.stop = true
    state.keep = false
    back!.vm.$emit('click')
    await view.vm.$nextTick()
    expect(state.phase).toBe('select')
    expect(state.folder).toBe('Images')
    expect(state.selected).toEqual([])
    expect(state.keep).toBe(true)
    state.toggle(paths[1])
    state.phase = 'confirm'
    await state.run()
    await view.vm.$nextTick()
    expect(run.mock.calls.map(([, items]) => items.map((item) => item.path))).toEqual([
      [paths[0]],
      [paths[1]],
    ])
    expect(view.get('[role="status"]').text()).toBe('Pictures shrunk: 1 · Saved 7 B')
  } finally {
    view.unmount()
    run.mockRestore()
  }
})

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
    await wrapper.vm.$nextTick()
    expect(state.selected.map((item: { path: string }) => item.path)).toEqual([
      'Images/two.png',
      'Images/one.jpg',
    ])
    expect(read).not.toHaveBeenCalled()
    const review = wrapper.findComponent({ name: 'Button' })
    expect(review.props('accent')).toBe(true)
    expect(review.props('text')).toBe('Review selection (2)')
    state.phase = 'confirm'
    await wrapper.vm.$nextTick()
    const start = () =>
      wrapper
        .findAllComponents({ name: 'Button' })
        .find((button) => button.props('text') === 'Shrink pictures')!
    expect(start().props('accent')).toBe(true)
    expect(start().props('warning')).toBe(false)
    state.keep = false
    await wrapper.vm.$nextTick()
    expect(start().props('accent')).toBe(false)
    expect(start().props('warning')).toBe(true)
  } finally {
    wrapper.unmount()
  }
})

it('shows where a restore saved the displaced destination bytes', async () => {
  const path = 'sample.jpg'
  const app = buildFakeVault([{ path }])
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const root = newOriginalsFolder()
  const store = shrinkOriginals(app as never)
  await store.backup(
    root,
    path,
    Uint8Array.of(10, 20, 30).buffer,
    Uint8Array.of(11, 12).buffer,
    () => {}
  )
  await app.vault.modifyBinary(app.vault.getFileByPath(path)!, Uint8Array.of(7).buffer)
  await store.finish()
  const wrapper = mount(KeptPictureOriginals, {
    props: { app: app as never, revision: 0, busy: false },
  })
  try {
    await vi.waitFor(() => expect(wrapper.text()).toContain('Put back'))
    const putBack = () => wrapper.findAll('button').find((button) => button.text() === 'Put back')!
    await putBack().trigger('click')
    expect(wrapper.text()).toContain(
      'Put the originals back in place of the smaller pictures? Pictures you changed since then stay as they are.'
    )
    await putBack().trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain(root + '/sample (before restore).jpg'))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Originals restored: 1'))
  } finally {
    wrapper.unmount()
  }
  const reopened = mount(KeptPictureOriginals, {
    props: { app: app as never, revision: 0, busy: false },
  })
  try {
    await vi.waitFor(() => expect(reopened.text()).toContain(root + '/sample (before restore).jpg'))
    expect(reopened.text()).not.toContain('Delete originals')
  } finally {
    reopened.unmount()
  }
})

it('explains separately why incomplete and changed pictures keep their originals', async () => {
  const paths = ['sample-incomplete.jpg', 'sample-edited.jpg']
  const app = buildFakeVault(paths.map((path) => ({ path })))
  Object.assign(GlobalStore.getInstance(), { _app: app })
  const root = newOriginalsFolder()
  const store = shrinkOriginals(app as never)
  for (const path of paths) {
    await store.backup(root, path, Uint8Array.of(1, 2).buffer, Uint8Array.of(3).buffer, () => {})
    await app.vault.modifyBinary(app.vault.getFileByPath(path)!, Uint8Array.of(4).buffer)
  }
  await store.confirm(root, paths[1])
  await store.finish()
  const wrapper = mount(KeptPictureOriginals, {
    props: { app: app as never, revision: 0, busy: false },
  })
  try {
    const remove = () =>
      wrapper.findAll('button').find((button) => button.text() === 'Delete originals')!
    await vi.waitFor(() => expect(remove()).toBeDefined())
    await remove().trigger('click')
    expect(
      wrapper
        .get('.abele-shrink-originals__confirm-actions')
        .findAll('button')
        .map((button) => button.text())
    ).toEqual(['Back', 'Delete originals'])
    expect(wrapper.text()).toContain(
      'Delete the originals for good? You will not be able to put them back.'
    )
    expect(wrapper.text()).not.toContain('not saved completely')
    await remove().trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        '1 original stays: its picture was not saved completely. Put it back first.'
      )
    )
    expect(wrapper.text()).toContain(
      '1 original stays because its picture has changed or is missing.'
    )
  } finally {
    wrapper.unmount()
  }
})
