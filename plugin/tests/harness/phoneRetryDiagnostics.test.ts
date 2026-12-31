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
  expect(script).toContain('if (ownsLeaf(previousLeaf)) app.workspace.setActiveLeaf')
  expect(script).not.toContain('if (previousLeaf?.view.containerEl.isConnected)')
})

it('checks fixture identity and reports the observed checkbox surface', () => {
  const script = source('checkboxStates')
  expect(script).toContain('view.file?.path ===')
  expect(script).toContain('observedSurface()')
})
