import { expect, it, vi } from 'vitest'
import 'obsidian'
import { printAttachmentLinks } from '@/markdown/printAttachments'
import { printReady } from '@/markdown/printReady'

it('prints named links for generic, empty and failed attachments and keeps working previews', async () => {
  const root = document.createElement('div')
  root.append(
    document.createRange().createContextualFragment(`
    <span class="internal-embed file-embed mod-generic" src="sample document.docx|Alias">
      <button>Open</button>
    </span>
    <span class="internal-embed" src="sample book.epub"><span>Book viewer</span></span>
    <span class="internal-embed" src="sample presentation.pptx"><span>Presentation viewer</span></span>
    <span class="internal-embed" src="sample offloaded.xlsx">
      <span data-v-app><span class="file-embed mod-generic abele-external-embed_card">Loading</span></span>
    </span>
    <span class="internal-embed image-embed" src="sample image.png">
      <img alt="Sample preview">
    </span>
    <span class="internal-embed image-embed" src="sample missing.png">
      <img alt="Sample missing picture">
    </span>
  `)
  )
  const resolve = vi.fn((link: string) =>
    link === 'sample document.docx' ? { name: link, path: 'Sample files/' + link } : null
  )
  const [preview, missing] = Array.from(root.querySelectorAll('img'))
  preview.decode = async () => {}
  missing.decode = async () => {
    throw new Error('Sample picture could not be decoded')
  }

  await printReady(root)
  printAttachmentLinks(root, 'Sample note.md', 'Sample vault', resolve)

  const links = Array.from(root.querySelectorAll('a'))
  expect(links.map((link) => link.textContent)).toEqual([
    'sample document.docx',
    'sample book.epub',
    'sample presentation.pptx',
    'sample offloaded.xlsx',
    'sample missing.png',
  ])
  expect(links[0].getAttribute('href')).toBe(
    'obsidian://open?vault=Sample%20vault&file=Sample%20files%2Fsample%20document.docx'
  )
  expect(resolve).toHaveBeenCalledWith('sample document.docx', 'Sample note.md')
  expect(root.querySelector('button')).toBeNull()
  expect(root.querySelector('img')?.alt).toBe('Sample preview')
})

it('resolves attachments against their containing embedded note', () => {
  const root = document.createElement('div')
  root.append(
    document.createRange().createContextualFragment(`
    <div class="internal-embed markdown-embed" src="Sample child">
      <span class="internal-embed file-embed mod-generic" src="sample.pdf#page=2"></span>
    </div>
  `)
  )
  const resolve = vi.fn((link: string, source: string) => {
    if (link === 'Sample child') return { name: 'Sample child.md', path: 'Sample/Sample child.md' }
    if (link === 'sample.pdf' && source === 'Sample/Sample child.md')
      return { name: 'sample.pdf', path: 'Sample/sample.pdf' }
    return null
  })

  printAttachmentLinks(root, 'Sample parent.md', 'Sample vault', resolve)

  const link = root.querySelector('.markdown-embed a')
  expect(link?.getAttribute('href')).toBe(
    'obsidian://open?vault=Sample%20vault&file=Sample%2Fsample.pdf%23page%3D2'
  )
})
