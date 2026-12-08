// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { closeFixtureLeaves } from '../e2e/helpers/fixtureBoundary'

it('unloads owned link-probe views before detach can persist their type', async () => {
  const source = readFileSync('tests/e2e/taskLinkClick.e2e.test.ts', 'utf8')
  const body = source.slice(
    source.indexOf('const closeOurs = '),
    source.indexOf('\n  const places = ')
  )
  const savedTypes: string[] = []
  const leaf = (type: string, owned: boolean) => ({
    __linkProbe: owned,
    view: { file: { path: owned ? 'Sample/Tasks/task.md' : 'Other/note.md' } },
    setViewState: vi.fn(async (state: { type: string }) => {
      type = state.type
    }),
    detach: vi.fn(() => savedTypes.push(type)),
  })
  const markdown = leaf('markdown', true),
    timeline = leaf('abele-timeline-sidebar-view', true)
  const unrelated = leaf('abele-timeline-sidebar-view', false)
  const app = {
    workspace: {
      getLeavesOfType: (type: string) => (type === 'markdown' ? [markdown] : [timeline, unrelated]),
    },
  }
  await new Function('app', 'folder', 'closeFixtureLeaves', body + '; return closeOurs()')(
    app,
    'Sample',
    closeFixtureLeaves
  )
  expect(savedTypes).toEqual(['empty', 'empty'])
  expect(unrelated.detach).not.toHaveBeenCalled()
})
