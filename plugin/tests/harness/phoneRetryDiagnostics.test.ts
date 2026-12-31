import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = (file: string) => readFileSync('tests/e2e/' + file + '.e2e.test.ts', 'utf8')

it('reports renderer errors from the footer probe with their message and phase', () => {
  const script = source('footerTasksMonth')
  expect(script).toContain('report.error = (${serializeRendererError.toString()})(e)')
  expect(script).toContain('throw restoreRendererError(report.error,')
})

it('restores a chat probe leaf only while it belongs to the workspace', () => {
  const script = source('chatPictures')
  expect(script).toContain('if (savedWorkspace) await phoneBoundary(window, savedWorkspace)')
  expect(script).toContain('else if (ownsLeaf(previousLeaf)) app.workspace.setActiveLeaf')
  expect(script).not.toContain('if (previousLeaf?.view.containerEl.isConnected)')
})

it('checks fixture identity and reports the observed checkbox surface', () => {
  const script = source('checkboxStates')
  expect(script).toContain('view.file?.path ===')
  expect(script).toContain('observedSurface()')
})

it('reopens the checkbox fixture after desktop phone emulation reloads', async () => {
  const script = source('checkboxStates')
  const template = script.match(/await enterPhone\(390, 844\)\s+asyncEval\((`[\s\S]*?`)\)/)?.[1]
  expect(template).toBeDefined()
  const file = { path: 'sample.md' }
  const events: string[] = []
  const leaf = {
    view: { file: null as typeof file | null },
    getViewState: () => ({ state: { file: file.path } }),
    loadIfDeferred: async () => {
      events.push('load')
    },
    openFile: async (target: typeof file) => {
      events.push('open')
      leaf.view.file = target
    },
  }
  const browserBody = new Function('NOTE', 'return ' + template)(file.path)
  const run = new Function('app', 'return (async () => {' + browserBody + '})()')
  await run({
    vault: { getFileByPath: () => file },
    workspace: {
      onLayoutReady: (ready: () => void) =>
        queueMicrotask(() => {
          events.push('layout')
          ready()
        }),
      getLeavesOfType: () => [leaf],
    },
  })
  expect(events).toEqual(['layout', 'load', 'open'])
  expect(leaf.view.file).toBe(file)
})
