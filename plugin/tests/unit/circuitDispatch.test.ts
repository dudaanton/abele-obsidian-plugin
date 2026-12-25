import { expect, it } from 'vitest'
import { renderDiagram } from '../../src/mermaid/renderMermaid'
import { createCheckDiagramTool } from '../../src/ai/tools/CheckDiagramTool'

it('routes circuit sources through the shared renderer and exposes warnings to agents', async () => {
  const source = '# sample\ncircuit\nU1: Sample\nnet OUT: U1.OUT'
  const result = await renderDiagram(source, 'light')
  expect(result).toMatchObject({ ok: true, type: 'circuit' })
  const check = await createCheckDiagramTool().execute('sample', { source })
  expect(check.content[0]).toMatchObject({
    type: 'text',
    text: expect.stringContaining('single-pin-net'),
  })
})
