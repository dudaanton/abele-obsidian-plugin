import 'obsidian'
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { printStyleScope } from '@/markdown/printMode'
import { getThemeColors } from '@/bases/echarts'

it.each([
  '<div class="callout abele-columns"><div class="callout abele-column"><div class="callout-content"></div></div></div>',
  '<div role="tabpanel"></div>',
  '<div class="callout"><div class="callout"><div class="callout-content"></div></div></div>',
  '<ul><li></li></ul>',
  '<table><tbody><tr><td></td></tr></tbody></table>',
])('uses the print palette inside %s', (container) => {
  const style = document.head.createEl('style', {
    text: readFileSync('src/markdown/print.css', 'utf8'),
  })
  const root = document.body.createDiv('print')
  root.innerHTML = container
  const target = Array.from(root.querySelectorAll<HTMLElement>('*')).at(-1)!
  target.innerHTML =
    '<div class="mermaid node-insert-event"><svg class="pele pele-flowchart"></svg></div>' +
    '<div class="abele-mermaid-host"><svg class="pele"></svg></div>' +
    '<div class="abele-print-chart"></div><figure class="abele-print-map"></figure><div class="abele-print-gallery"></div>'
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
