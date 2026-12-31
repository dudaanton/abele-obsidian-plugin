import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { TIMELINE_FIXTURE_PROBE } from '../e2e/helpers/timelineFixture'

it('waits for the task index to appear before requiring a published fixture', async () => {
  const store = { tasksList: { value: null as null | { tasks: Map<string, { dates: number[] }> } } }
  const create = new Function(
    'app',
    'window',
    'until',
    TIMELINE_FIXTURE_PROBE + '\nreturn createTask("sample.md", "sample")'
  )
  const file = { path: 'sample.md' }
  await expect(
    create(
      {
        vault: { create: async () => file },
        metadataCache: { getFileCache: () => ({ frontmatter: { type: 'task' } }) },
      },
      { __abeleTest: { GlobalStore: { getInstance: () => store } } },
      async (ready: () => unknown) => {
        expect(ready()).toBeFalsy()
        store.tasksList.value = { tasks: new Map([[file.path, { dates: [1] }]]) }
        expect(ready()).toBeTruthy()
      }
    )
  ).resolves.toBe(file)
})

it('preserves phone boundary documents and generation in the file log', () => {
  const read = (file: string) => readFileSync('tests/e2e/helpers/' + file + '.ts', 'utf8')
  expect(read('liveWindow')).toContain("console.info('Phone boundary:', raw)")
  expect(read('phoneState')).toContain('timeOrigin: window.performance?.timeOrigin')
})

it('reports scanned inventory and modal owners when shrink pictures never mounts', () => {
  const source = readFileSync('tests/e2e/helpers/shrinkPicturesScenario.ts', 'utf8')
  expect(source).toContain('with dialog evidence')
  expect(source).toContain('app.vault.getFiles().length')
  expect(source).toContain('doc.querySelector(selector)')
})
