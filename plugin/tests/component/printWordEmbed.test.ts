import { expect, it } from 'vitest'
import type { App, MarkdownRenderChild, MarkdownPostProcessorContext } from 'obsidian'
import { printDocumentEmbeds } from '@/markdown/printDocumentEmbeds'
import { sampleDocx, paragraph } from '../fixtures/docx/sampleDocx'
import { buildFakeVault } from '../helpers/fakeVault'
// Compile the lazy renderer before exercising the export's production deadline.
import '@/ooxml/vaultAdapter'
import '@/word/vaultAdapter'
import '@/word/pageAdapter'
import '@/word/WordPage.vue'
import { sampleXlsx } from '../fixtures/xlsx/sampleXlsx'
import '@/spreadsheet/vaultAdapter'

it('prints all visible workbook sheets with cached values and sparse cell coordinates', async () => {
  const app = buildFakeVault([])
  Object.assign(app.vault, { getName: () => 'Sample vault' })
  const bytes = Uint8Array.from(
    sampleXlsx(
      '<row r="2"><c r="B2" t="inlineStr"><is><t>Sample cell</t></is></c>' +
        ['C', 'D', 'E', 'F', 'G', 'H'].map((column) => `<c r="${column}2"><v>1</v></c>`).join('') +
        '</row>' +
        '<row r="9000"><c r="Z9000"><f>2+2</f><v>4</v></c></row>'
    )
  )
  await app.vault.createBinary('sample.xlsx', bytes.buffer)
  const root = document.body.createDiv('print')
  root.createSpan({ cls: 'internal-embed', attr: { src: 'sample.xlsx' } })
  const children: MarkdownRenderChild[] = []
  try {
    await printDocumentEmbeds(
      root,
      app as unknown as App,
      {
        sourcePath: 'Sample note.md',
        addChild(child: MarkdownRenderChild) {
          child.load()
          children.push(child)
        },
      } as MarkdownPostProcessorContext
    )
    const tables = Array.from(root.querySelectorAll('table'))
    expect(tables.map((table) => table.caption?.textContent)).toEqual(['Sample', 'Sample', 'Other'])
    expect(tables[0].querySelectorAll('tbody tr')).toHaveLength(1)
    expect(tables[1].querySelectorAll('tbody tr')).toHaveLength(1)
    expect(tables[0].textContent).toContain('Sample cell')
    expect(tables[1].textContent).toContain('9000')
    expect(tables[1].querySelector('[data-cell="Z9000"]')?.textContent).toBe('4')
    expect(tables[2].querySelector('[data-cell="A1"]')?.textContent).toBe('60')
  } finally {
    children.forEach((child) => child.unload())
    root.remove()
  }
}, 20_000)

it('prints the local Word document and leaves a link for a missing document', async () => {
  const app = buildFakeVault([])
  Object.assign(app.vault, { getName: () => 'Sample vault' })
  const bytes = Uint8Array.from(sampleDocx(paragraph('Sample embedded Word body')))
  await app.vault.createBinary('sample.docx', bytes.buffer)
  const root = document.body.createDiv('print')
  root.createSpan({ cls: 'internal-embed', attr: { src: 'sample.docx' } })
  root.createSpan({ cls: 'internal-embed', attr: { src: 'sample-missing.docx' } })
  const note = root.createSpan({ cls: 'internal-embed', attr: { src: 'Sample docx' } })
  const children: MarkdownRenderChild[] = []
  try {
    await printDocumentEmbeds(
      root,
      app as unknown as App,
      {
        sourcePath: 'Sample note.md',
        addChild(child: MarkdownRenderChild) {
          child.load()
          children.push(child)
        },
      } as MarkdownPostProcessorContext
    )
    const [preview, missing] = Array.from(root.querySelectorAll('.abele-print-docx-embed'))
    expect(preview.textContent).toContain('Sample embedded Word body')
    expect(preview.querySelector('button, textarea, [role="toolbar"]')).toBeNull()
    expect(missing.textContent).toBe('sample-missing.docx')
    expect(missing.querySelector('a')?.href).toContain('file=sample-missing.docx')
    expect(root.contains(note)).toBe(true)
  } finally {
    children.forEach((child) => child.unload())
    root.remove()
  }
}, 20_000)
