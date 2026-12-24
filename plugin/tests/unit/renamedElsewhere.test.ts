/**
 * A note renamed after its text on another device. Its new text and its new name come apart: with
 * the text here first, this device is due to rename the note as well, and the new file may have
 * arrived by then. One note must not become two.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { taskFileTarget } from '@/helpers/taskFileName'
import { transactionFileTarget } from '@/helpers/transactionFileName'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { buildFakeTaskVault } from '../helpers/fakeTaskVault'

const note = (type: string, text = 'Groceries', extra = '') =>
  `---\ntype: ${type}\ndate: '2026-09-20'\n${extra}---\n\n${text}\n`

beforeEach(() => {
  const config = AbeleConfig.getInstance()
  config.transactionPathTemplate = 'Finance/{{title}}'
  config.timeEntryPathTemplate = 'Time/{{groups}} {{start}}'
})

describe('a note whose new name has already arrived', () => {
  it.each([
    ['transaction', 'Finance', transactionFileTarget],
    ['task', 'Tasks', taskFileTarget],
  ] as const)('keeps its old one, for its removal to find: %s', async (type, folder, target) => {
    const vault = buildFakeTaskVault({
      [`${folder}/Old.md`]: note(type),
      [`${folder}/Groceries.md`]: note(type),
    })
    expect(await target(vault.app, vault.file(`${folder}/Old.md`)!)).toBeNull()
  })

  it.each([
    ['transaction', 'Finance', transactionFileTarget],
    ['task', 'Tasks', taskFileTarget],
  ] as const)('is still told from another note by that name: %s', async (type, folder, target) => {
    const vault = buildFakeTaskVault({
      [`${folder}/Old.md`]: note(type),
      [`${folder}/Groceries.md`]: note(type, 'Groceries\n\nanother one'),
    })
    expect(await target(vault.app, vault.file(`${folder}/Old.md`)!)).toBe(
      `${folder}/Groceries (1).md`
    )
  })

  it.each([
    [true, []],
    [false, [['Time/Old.md', 'Time/Timer 10-00 (1).md']]],
  ])('holds for a time entry, same note: %s', async (same, renames) => {
    const entry = note('time-entry', '', 'start: 2026-09-20T10:00\n')
    const vault = buildFakeTaskVault({
      'Time/Old.md': entry,
      'Time/Timer 10-00.md': same ? entry : `${entry}more\n`,
    })
    const handlers: Array<(file: unknown) => void> = []
    vault.app.vault.on = (name: string, handler: (file: unknown) => void) => {
      if (name === 'modify') handlers.push(handler)
      return {}
    }
    vault.app.vault.offref = () => {}
    const store = GlobalStore.getInstance()
    store.initialized.value = false
    store.init(vault.app)
    for (const handler of handlers) handler(vault.file('Time/Old.md'))
    await flushPromises()
    await flushPromises()
    expect(vault.renames).toEqual(renames)
  })
})
