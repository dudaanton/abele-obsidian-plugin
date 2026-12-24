/**
 * "Restore all deleted since…" in the Deleted files dialog (phase 3b, decision 8).
 *
 * The files are picked by the time the server recorded each delete, from a preset or a time the
 * person gives; how many is said before anything happens, the question names the count, the
 * first files and the devices that deleted them, and what is said afterwards counts what came
 * back, what came back under a new name, and what did not.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { Notice } from 'obsidian'
import type { CommitOpResult, TrashItem } from '@abele/sync-sdk/protocol'
import RestoreSince from '@/components/sync/RestoreSince.vue'
import Button from '@/components/obsidian/Button.vue'
import ConfirmModal from '@/components/obsidian/ConfirmModal.vue'
import Dropdown from '@/components/obsidian/Dropdown.vue'
import Input from '@/components/obsidian/Input.vue'
import Setting from '@/components/obsidian/Setting.vue'
import * as TokenHistory from '@/sync/tokenHistory'
import { DISCONNECTED_STATUS, type SyncStatus } from '@/sync/status'
import { useVault } from '../helpers/testEnv'
import { SyncCancelled } from '@abele/sync-sdk/core'

const STUBS = { ObsidianModal: { template: '<div><slot /></div>' }, Dropdown: true }

/** 15:00 on this device's clock; the items are placed around it. */
const NOW = new Date(2026, 8, 27, 15, 0)
const at = (hours: number, minutes = 0): string =>
  new Date(2026, 8, 27, hours, minutes).toISOString()

const laptop = { kind: 'device' as const, id: 'd1', name: 'MacBook' }
const phone = { kind: 'device' as const, id: 'd2', name: 'Phone' }

const item = (
  id: string,
  path: string,
  deletedAt: string,
  by: TrashItem['deleted_by'] = laptop
): TrashItem => ({
  file_id: id,
  path,
  kind: 'note',
  deleted_at: deletedAt,
  last_version_id: `v-${id}`,
  size: 10,
  deleted_by: by,
})

const ITEMS: TrashItem[] = [
  item('f1', 'Notes/one.md', at(14, 30)),
  item('f2', 'Notes/two.md', at(14, 10), phone),
  item('f3', 'Notes/three.md', at(9)),
  item('f4', 'Notes/yesterday.md', new Date(2026, 8, 26, 23, 0).toISOString()),
]

const applied = (id: string, path: string): CommitOpResult => ({
  status: 'applied',
  file_id: id,
  version_id: `v-new-${id}`,
  seq: 1,
  path,
  sha: 'sha',
  size: 10,
  mtime: 0,
})

const client = { restoreDeletedMany: vi.fn() }

const service = {
  status: ref<SyncStatus>({ ...DISCONNECTED_STATUS, state: 'idle' }),
  connection: ref({ vaultId: 'v1' }),
  client: vi.fn(() => client),
  syncNow: vi.fn(),
  stateOf: () => service.status.value.state,
  note: vi.fn(),
}

const open = (items: TrashItem[] = ITEMS) =>
  mount(RestoreSince, { props: { items }, global: { stubs: STUBS } })
type View = ReturnType<typeof open>
it('does not report a cancelled restore batch as a server failure', async () => {
  let cancel!: (reason: unknown) => void
  client.restoreDeletedMany.mockReturnValueOnce(
    new Promise((_, reject) => {
      cancel = reject
    })
  )
  const hide = vi.spyOn(Notice.prototype, 'hide')
  const view = open()
  await button(view, 'Restore')!.trigger('click')
  view.findComponent(ConfirmModal).vm.$emit('confirm')
  await flushPromises()
  // Explicit actions now show a single progress notice. Cancellation must dismiss it
  // without adding a failure notice, and release the Restore control for a later retry.
  const progressNotices = [...Notice.shown]
  expect(new Set(progressNotices).size).toBe(1)
  cancel(new SyncCancelled())
  await flushPromises()
  expect(view.text()).not.toContain('sync stopped')
  expect(Notice.shown).toEqual(progressNotices)
  expect(hide).toHaveBeenCalledOnce()
  expect(button(view, 'Restore')!.props('disabled')).toBe(false)
})

const button = (view: View, prefix: string) =>
  view.findAllComponents(Button).find((b) => (b.props('text') as string).startsWith(prefix))

const preview = (view: View): string => view.findComponent(Setting).props('desc') as string

async function choose(view: View, preset: string): Promise<void> {
  view.findComponent(Dropdown).vm.$emit('update:model-value', preset)
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  useVault([])
  Notice.shown.length = 0
  service.status.value = { ...DISCONNECTED_STATUS, state: 'idle' }
  client.restoreDeletedMany.mockImplementation(async (ids: string[]) =>
    ids.map((id) => applied(id, ITEMS.find((one) => one.file_id === id)!.path))
  )
  vi.spyOn(TokenHistory, 'tokenHistory').mockReturnValue(service as never)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('picking what to restore', () => {
  it('starts with the last hour, by the time the server recorded each delete', () => {
    const view = open()

    expect(preview(view)).toContain('2 files deleted since then')
    expect(button(view, 'Restore')!.props('text')).toBe('Restore 2…')
  })

  it('takes everything deleted today', async () => {
    const view = open()
    await choose(view, 'today')

    expect(preview(view)).toContain('3 files deleted since then')
  })

  it('takes a time the person gives', async () => {
    const view = open()
    await choose(view, 'custom')
    view.findComponent(Input).vm.$emit('update:model-value', '2026-09-26T22:00')
    await flushPromises()

    expect(preview(view)).toContain('4 files deleted since then')
  })

  it('takes a time a picker commits without an input event', async () => {
    const view = open()
    await choose(view, 'custom')
    view.findComponent(Input).vm.$emit('commit', '2026-09-26T22:00')
    await flushPromises()

    expect(preview(view)).toContain('4 files deleted since then')
  })

  it('counts the last hour from when Restore is pressed, not from when the dialog opened', async () => {
    const view = open()
    vi.setSystemTime(new Date(2026, 8, 27, 15, 20))

    await button(view, 'Restore')!.trigger('click')

    expect(view.findComponent(ConfirmModal).props('title')).toBe('Restore 1 file?')
  })

  it('offers nothing to restore when nothing went since then', async () => {
    const view = open([ITEMS[3]!])

    expect(preview(view)).toContain('Nothing was deleted since then')
    expect(button(view, 'Restore')!.props('disabled')).toBe(true)
  })
})

describe('restoring them', () => {
  it('asks first, naming the count, the first files and who deleted them', async () => {
    const view = open()

    await button(view, 'Restore')!.trigger('click')

    expect(client.restoreDeletedMany).not.toHaveBeenCalled()
    const confirm = view.findComponent(ConfirmModal)
    expect(confirm.props('title')).toBe('Restore 2 files?')
    expect(confirm.props('message')).toContain('Notes/one.md')
    expect(confirm.props('message')).toContain('1 by MacBook, 1 by Phone')
  })

  it('restores exactly those, syncs, and counts what came back and how', async () => {
    client.restoreDeletedMany.mockResolvedValue([
      applied('f1', 'Notes/one.md'),
      applied('f2', 'Notes/two 1.md'),
    ])
    const view = open()
    await button(view, 'Restore')!.trigger('click')

    view.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()

    expect(client.restoreDeletedMany.mock.calls[0]![0]).toEqual(['f1', 'f2'])
    expect(service.syncNow).toHaveBeenCalled()
    expect(Notice.shown).toContain(
      'Restored 2; 1 came back under a new name because the old one was taken; 0 failed.'
    )
    expect(view.emitted('restored')).toEqual([[['f1', 'f2']]])
  })

  it('counts a file no longer in the trash as not restored, and takes it off the list', async () => {
    client.restoreDeletedMany.mockResolvedValue([
      applied('f1', 'Notes/one.md'),
      { status: 'rejected', code: 'not_found', message: 'not in the trash' },
    ])
    const view = open()
    await button(view, 'Restore')!.trigger('click')

    view.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()

    expect(Notice.shown).toContain(
      'Restored 1; 0 came back under a new name because the old one was taken; 1 failed.'
    )
    expect(view.emitted('restored')).toEqual([[['f1', 'f2']]])
  })

  it('says the files arrive when sync resumes, while it is paused', async () => {
    service.status.value = { ...service.status.value, state: 'paused' }
    const view = open()
    await button(view, 'Restore')!.trigger('click')

    view.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()

    expect(Notice.shown.some((text) => text.includes('when sync is resumed'))).toBe(true)
  })

  it('retries a failed restore under the same key, so what landed answers as landed', async () => {
    client.restoreDeletedMany.mockRejectedValueOnce(new Error('the answer was lost'))
    const view = open()
    await button(view, 'Restore')!.trigger('click')
    view.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()

    await button(view, 'Restore')!.trigger('click')
    view.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()

    const [first, second] = client.restoreDeletedMany.mock.calls
    expect(second![0]).toEqual(first![0])
    expect(second![1]).toBe(first![1])
  })

  /**
   * pi review #8: the answer to a batch the server took is lost, the dialog is closed, and
   * Restore is pressed again in a new one. The same files go under the same key, so the server
   * answers with what it did the first time rather than `not_found`.
   */
  it('retries under the same key after the dialog was closed and opened again', async () => {
    client.restoreDeletedMany.mockRejectedValueOnce(new Error('the answer was lost'))
    const first = open()
    await button(first, 'Restore')!.trigger('click')
    first.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()
    first.unmount()

    const again = open()
    await button(again, 'Restore')!.trigger('click')
    again.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()

    const [before, after] = client.restoreDeletedMany.mock.calls
    expect(after![0]).toEqual(before![0])
    expect(after![1]).toBe(before![1])
  })

  it('uses a fresh key once a restore has got through', async () => {
    const first = open()
    await button(first, 'Restore')!.trigger('click')
    first.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()
    first.unmount()

    const again = open()
    await button(again, 'Restore')!.trigger('click')
    again.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()

    const [before, after] = client.restoreDeletedMany.mock.calls
    expect(after![1]).not.toBe(before![1])
  })

  it('syncs what came back when a later batch fails', async () => {
    const many = Array.from({ length: 1001 }, (_, n) => item(`m${n}`, `Notes/m${n}.md`, at(14, 50)))
    client.restoreDeletedMany
      .mockImplementationOnce(async (ids: string[]) =>
        ids.map((id) => applied(id, `Notes/${id}.md`))
      )
      .mockRejectedValueOnce(new Error('the server went away'))
    const view = open(many)
    await button(view, 'Restore')!.trigger('click')

    view.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()

    expect(view.text()).toContain('Restoring stopped after 1000 of 1001')
    expect(service.syncNow).toHaveBeenCalled()
  })

  it('takes restored files off the list when only the pull after them fails', async () => {
    service.syncNow.mockRejectedValueOnce(new Error('the connection was lost'))
    const view = open()
    await button(view, 'Restore')!.trigger('click')
    view.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()
    expect(view.emitted('restored')).toEqual([[['f1', 'f2']]])
    expect(view.text()).not.toContain('the connection was lost')
    expect(Notice.shown.at(-1)).toContain('at the next sync that gets through')
    expect(button(view, 'Restore')!.props('disabled')).toBe(false)
  })

  it('can restore again after a later batch and the pull both failed', async () => {
    const many = Array.from({ length: 1001 }, (_, n) => item(`m${n}`, `Notes/m${n}.md`, at(14, 50)))
    client.restoreDeletedMany
      .mockImplementationOnce(async (ids: string[]) =>
        ids.map((id) => applied(id, `Notes/${id}.md`))
      )
      .mockRejectedValueOnce(new Error('the server went away'))
    service.syncNow.mockRejectedValueOnce(new Error('the connection was lost'))
    const view = open(many)
    await button(view, 'Restore')!.trigger('click')
    view.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()
    expect(view.text()).toContain('Restoring stopped after 1000 of 1001')
    expect(button(view, 'Restore')!.props('disabled')).toBe(false)
  })

  it('says what went wrong, and restores nothing more, when the server fails', async () => {
    client.restoreDeletedMany.mockRejectedValue(new Error('the server went away'))
    const view = open()
    await button(view, 'Restore')!.trigger('click')

    view.findComponent(ConfirmModal).vm.$emit('confirm')
    await flushPromises()

    expect(view.text()).toContain('the server went away')
    expect(view.emitted('restored')).toBeFalsy()
  })
})
