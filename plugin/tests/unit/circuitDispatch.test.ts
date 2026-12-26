// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { placeDiagram, renderDiagram } from '../../src/mermaid/renderMermaid'
import { svgMarkup } from '../../src/mermaid/diagramExport'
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

it('mounts independent accessible copies and exports an internal component link', async () => {
  const result = await renderDiagram(
    `circuit
U1: Sample
link U1 "Examples/Sample component"
nc U1.NC`,
    'dark'
  )
  if (!result.ok) throw new Error(result.error)
  const first = placeDiagram(document.createElement('div'), result)
  const second = placeDiagram(document.createElement('div'), result)
  const firstTitle = first.querySelector('title')
  const secondTitle = second.querySelector('title')
  expect(firstTitle?.id).toBeTruthy()
  expect(firstTitle?.id).not.toBe(secondTitle?.id)
  expect(first.getAttribute('aria-labelledby')).toContain(firstTitle?.id)
  expect(first.querySelector('a.internal-link')?.getAttribute('data-href')).toBe(
    'Examples/Sample component'
  )
  expect(svgMarkup(first)).toContain('Examples/Sample component')
})

it.each(['circuit\nA: block', 'flowchart LR\nA --> B'])(
  'preserves text when remapping %s',
  async (source) => {
    const result = await renderDiagram(source, 'light')
    if (!result.ok) throw new Error(result.error)
    const original = result.renderId
    const svg = placeDiagram(document.createElement('div'), {
      ...result,
      svg: `<svg aria-labelledby="${original}-name" aria-describedby="${original}-name other">
        <title id="${original}-name">${original}-name</title>
        <defs><marker id="${original}-arrow"/></defs>
        <path marker-end="url(#${original}-arrow)"/>
        <use href="#${original}-name"/>
        <text>${original}-name</text>
      </svg>`,
    })
    expect(svg.querySelector('title')?.id).toBe(svg.id + '-name')
    expect(svg.getAttribute('aria-describedby')).toBe(svg.id + '-name other')
    expect(svg.querySelector('path')?.getAttribute('marker-end')).toBe('url(#' + svg.id + '-arrow)')
    expect(svg.querySelector('use')?.getAttribute('href')).toBe('#' + svg.id + '-name')
    expect(svg.querySelector('title')?.textContent).toBe(original + '-name')
    expect(svg.querySelector('text')?.textContent).toBe(original + '-name')
  }
)
