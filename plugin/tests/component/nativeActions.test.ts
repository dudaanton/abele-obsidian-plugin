import { expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import NativeActions from '@/components/github/NativeActions.vue'
import PullRequestDialog from '@/components/nodeWork/PullRequestDialog.vue'
import { deferred } from '../helpers/deferred'
import { ForgejoUnknownWrite } from '@/forge/forgejoClient'
import { useVault } from '../helpers/testEnv'
it('cancels native PR creation without submitting or offering an unsupported draft', async () => {
  useVault([])
  const view = mount(PullRequestDialog, {
    props: {
      branch: 'sample-topic',
      base: 'main',
      commits: 1,
      files: 1,
      initialTitle: 'Sample change',
      host: 'Gitea',
      draftSupported: false,
    },
  })
  expect(view.find('[aria-label="Open as a draft"]').exists()).toBe(false)
  expect(view.text()).toContain('Draft creation is not available')
  await view
    .findAll('button')
    .find((b) => b.text() === 'Cancel')!
    .trigger('click')
  expect(view.emitted('cancel')).toHaveLength(1)
  expect(view.emitted('create')).toBeUndefined()
  view.unmount()
})
it('writes only on submit, keeps failed comments, and cancels merge without a request', async () => {
  useVault([])
  const writer = {
    comment: vi.fn().mockRejectedValue(new Error('Check the service')),
    merge: vi.fn(),
  }
  const view = mount(NativeActions, {
    props: {
      draftKey: 'sample-failed',
      writer,
      number: 14,
      head: 'a'.repeat(40),
      open: true,
      pull: true,
    },
  })
  await view.find('textarea').setValue('Sample comment')
  expect(writer.comment).not.toHaveBeenCalled()
  await view
    .findAll('button')
    .find((b) => b.text() === 'Comment')!
    .trigger('click')
  await flushPromises()
  expect(writer.comment).toHaveBeenCalledWith(14, 'Sample comment')
  expect((view.find('textarea').element as HTMLTextAreaElement).value).toBe('Sample comment')
  expect(view.text()).toContain('Check the service')
  await view
    .findAll('button')
    .find((b) => b.text() === 'Merge')!
    .trigger('click')
  expect(writer.merge).not.toHaveBeenCalled()
  view.unmount()
})
const box = (view: ReturnType<typeof mount>) => view.find('textarea').element as HTMLTextAreaElement
const press = (view: ReturnType<typeof mount>) =>
  view
    .findAll('button')
    .find((b) => b.text() === 'Comment')!
    .trigger('click')
it('keeps a comment on its way from being sent again by a box opened meanwhile', async () => {
  useVault([])
  const sending = deferred<void>()
  const writer = { comment: vi.fn(() => sending.promise), merge: vi.fn() }
  const show = (draftKey: string) =>
    mount(NativeActions, { props: { draftKey, writer, number: 14, open: true, pull: true } })
  const first = show('sample-sending')
  await first.find('textarea').setValue('Sample comment')
  await press(first)
  first.unmount()
  const second = show('sample-sending')
  expect(box(second).value).toBe('Sample comment')
  await press(second)
  expect(writer.comment).toHaveBeenCalledOnce()
  sending.resolve()
  await flushPromises()
  expect(box(second).value).toBe('')
  const other = show('sample-other')
  expect(box(other).value).toBe('')
  second.unmount()
  other.unmount()
})

/** A comment sent from a box that closed before the service answered. */
async function sentThenClosed(draftKey: string) {
  useVault([])
  const sending = deferred<void>()
  const writer = {
    comment: vi.fn((_number: number, _body: string) => sending.promise),
    merge: vi.fn(),
  }
  const show = () =>
    mount(NativeActions, { props: { draftKey, writer, number: 14, open: true, pull: true } })
  const first = show()
  await first.find('textarea').setValue('Sample comment')
  await press(first)
  first.unmount()
  return { sending, writer, show }
}
it('refreshes the conversation from the box that is open when the comment arrives', async () => {
  const { sending, show } = await sentThenClosed('sample-arrives')
  const second = show()
  await flushPromises()
  expect(second.emitted('refresh')).toBeUndefined()
  sending.resolve()
  await flushPromises()
  expect(box(second).value).toBe('')
  expect(second.emitted('refresh')).toHaveLength(1)
  second.unmount()
})
it('refreshes once when the comment arrived with no box open', async () => {
  const { sending, show } = await sentThenClosed('sample-arrived')
  sending.resolve()
  await flushPromises()
  const second = show()
  await flushPromises()
  expect(second.emitted('refresh')).toHaveLength(1)
  second.unmount()
  const third = show()
  await flushPromises()
  expect(third.emitted('refresh')).toBeUndefined()
  third.unmount()
})
it.each(['before', 'after'])('shows a refusal in a box opened %s the answer', async (when) => {
  const { sending, writer, show } = await sentThenClosed(`sample-refused-${when}`)
  let second = when === 'before' ? show() : undefined
  sending.reject(new Error('Sample refusal'))
  await flushPromises()
  second ??= show()
  expect(second.find('[role="alert"]').text()).toBe('Sample refusal')
  expect(box(second).value).toBe('Sample comment')
  expect(box(second).disabled).toBe(false)
  expect(second.emitted('refresh')).toBeUndefined()
  // The next attempt starts clean.
  writer.comment.mockResolvedValue(undefined)
  await press(second)
  await flushPromises()
  expect(second.find('[role="alert"]').exists()).toBe(false)
  expect(second.emitted('refresh')).toHaveLength(1)
  second.unmount()
})
it.each(['before', 'after'])(
  'warns of an unknown outcome in a box opened %s it, and holds sending there',
  async (when) => {
    const { sending, writer, show } = await sentThenClosed(`sample-unknown-${when}`)
    let second = when === 'before' ? show() : undefined
    sending.reject(new ForgejoUnknownWrite())
    await flushPromises()
    second ??= show()
    expect(second.find('[role="alert"]').text()).toContain('Check the service')
    expect(box(second).disabled).toBe(true)
    await press(second)
    expect(writer.comment).toHaveBeenCalledOnce()
    second.unmount()
    // Once seen, the box opens for writing again, and still says what is not known.
    const third = show()
    expect(third.find('[role="alert"]').text()).toContain('Check the service')
    expect(box(third).disabled).toBe(false)
    third.unmount()
  }
)
