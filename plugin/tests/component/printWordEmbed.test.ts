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
