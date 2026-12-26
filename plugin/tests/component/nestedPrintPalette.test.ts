import 'obsidian'
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { printStyleScope } from '@/markdown/printMode'
import { getThemeColors } from '@/bases/echarts'

it.each([
  [
    'columns',
    [
      ['div', 'callout abele-columns'],
      ['div', 'callout abele-column'],
      ['div', 'callout-content'],
    ],
  ],
  ['tab', [['div', 'sample-tab']]],
  [
    'nested callout',
    [
      ['div', 'callout'],
      ['div', 'callout'],
      ['div', 'callout-content'],
    ],
  ],
  [
    'list',
    [
      ['ul', ''],
      ['li', ''],
    ],
  ],
  [
    'table cell',
    [
      ['table', ''],
      ['tbody', ''],
      ['tr', ''],
      ['td', ''],
    ],
  ],
] as const)('uses the print palette inside a %s', (name, container) => {
  const style = document.head.createEl('style', {
    text: readFileSync('src/markdown/print.css', 'utf8'),
  })
  const root = document.body.createDiv('print')
  let target = root as HTMLElement
  for (const [tag, cls] of container) target = target.createEl(tag, { cls })
  if (name === 'tab') target.setAttribute('role', 'tabpanel')
  for (const [host, diagram] of [
    ['mermaid node-insert-event', 'pele pele-flowchart'],
    ['abele-mermaid-host', 'pele'],
  ]) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('class', diagram)
    target.createDiv(host).append(svg)
  }
  target.createDiv('abele-print-chart')
  target.createEl('figure', { cls: 'abele-print-map' })
  target.createDiv('abele-print-gallery')
  const compute = window.getComputedStyle.bind(window)
  const mock = vi
    .spyOn(window, 'getComputedStyle')
    .mockImplementation((element) =>
      element.classList.contains('abele-print-palette-swatch')
        ? ({ backgroundColor: 'rgb(24, 24, 24)' } as CSSStyleDeclaration)
        : compute(element)
    )
  try {
    for (const selector of ['.abele-print-chart', '.abele-print-map', '.abele-print-gallery'])
      expect(printStyleScope(target.querySelector(selector)!)).toBe(root)
    expect(getThemeColors(target.querySelector('.abele-print-chart')!).text).toBe('#171717')
    for (const svg of target.querySelectorAll('svg')) {
      const palette = window.getComputedStyle(svg)
      expect(palette.getPropertyValue('--pele-surface').trim()).toBe('#f4f4f4')
      expect(palette.getPropertyValue('--pele-fg').trim()).toBe('#171717')
    }
  } finally {
    mock.mockRestore()
    root.remove()
    style.remove()
  }
})
