/** "Find and create aliases" of the editor's menu, down to the properties of the notes linked to. */
import { afterEach, expect, it, vi } from 'vitest'
import { Menu, Notice, type Plugin } from 'obsidian'
import { registerWorkspaceEvents } from '@/startup/registerWorkspaceEvents'
import { configureAbele, useVault } from '../helpers/testEnv'
import type { FakeApp } from '../helpers/fakeVault'

vi.mock('@/sync/external/registerActions', () => ({ registerExternalFileActions: () => {} }))
vi.mock('@/sync/external/registerPresentation', () => ({ registerExternalPresentation: () => {} }))
vi.mock('@/commands/noteMenu', () => ({ registerNoteMenu: () => {} }))

afterEach(() => vi.restoreAllMocks())

async function run(app: FakeApp, selection: string) {
  configureAbele()
  const onMenu: ((menu: Menu, editor: unknown) => void)[] = []
  Object.assign(app.workspace, {
    on: (name: string, fn: (menu: Menu, editor: unknown) => void) => {
      if (name === 'editor-menu') onMenu.push(fn)
      return {}
    },
    getActiveViewOfType: () => null,
  })
  registerWorkspaceEvents({ app, register: () => {}, registerEvent: () => {} } as unknown as Plugin)
  const menu = new Menu()
  for (const fn of onMenu) fn(menu, { getSelection: () => selection, getValue: () => selection })
  const item = (menu.items as unknown as { title: string; handler: () => unknown }[]).find(
    (i) => i.title === 'Find and create aliases'
  )
  await item.handler()
}

const note = (content: string) => {
  const app = useVault([{ path: 'Notes/Sample.md', content }])
  return { app, text: () => app.vault.read(app.vault.getFileByPath('Notes/Sample.md')) }
}

it('adds the alias beside the ones there, keeping the text', async () => {
  const { app, text } = note('---\naliases:\n  - First\n---\nWords\n')
  await run(app, 'See [[Notes/Sample|Second]].')
  expect(await text()).toBe('---\naliases:\n  - First\n  - Second\n---\nWords\n')
})

it('adds an alias once when the selection names it twice', async () => {
  const { app, text } = note('Words\n')
  app.metadataCache.getFileCache = () => null // Not indexed again in between.
  await run(app, '[[Notes/Sample|Second]] and [[Notes/Sample|Second]]')
  expect(await text()).toBe('---\naliases:\n  - Second\n---\nWords\n')
})

it('leaves an alias another device has just added as it is', async () => {
  const { app, text } = note('Words\n')
  const theirs = '---\naliases:\n  - Second\n---\nWords\n'
  app.metadataCache.getFileCache = () => null
  await app.vault.modify(app.vault.getFileByPath('Notes/Sample.md'), theirs)
  await run(app, '[[Notes/Sample|Second]]')
  expect(await text()).toBe(theirs)
  expect(Notice.shown.at(-1)).toBe('All aliases already exist')
})
