import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { Notice } from 'obsidian'
import { useGalleryImports } from '@/composables/useGalleryImports'
import type { Gallery } from '@/entities/Gallery'
import { useVault } from '../helpers/testEnv'

describe('gallery drop ownership', () => {
  it('leaves readonly galleries out of system-file drag handling', async () => {
    const gallery = { readonly: true } as Gallery
    const imports = useGalleryImports({ gallery }, ref(null))
    const event = {
      dataTransfer: { types: ['Files'], files: [new File(['sample'], 'sample.png')] },
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    }
    imports.onDragEnter(event as unknown as DragEvent)
    await imports.onDrop(event as unknown as DragEvent)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.stopPropagation).not.toHaveBeenCalled()
    expect(imports.draggingFiles.value).toBe(false)
  })
})

describe('files imported into a gallery that is no longer there', () => {
  it.each([
    [true, 'Added 1 file to gallery'],
    [false, 'sample.png'],
  ])('tells the truth when the note took them: %s', async (written, words) => {
    const app = useVault([{ path: 'sample.md', content: '' }])
    Notice.shown.length = 0
    const photo = new File(['sample'], 'sample.png', { type: 'image/png' })
    Object.defineProperty(photo, 'arrayBuffer', {
      value: async () => new TextEncoder().encode('sample').buffer,
    })
    const gallery = { filePath: 'sample.md', addImages: () => written } as unknown as Gallery
    const imports = useGalleryImports({ gallery }, ref(null))
    await imports.onDrop({
      dataTransfer: { types: ['Files'], files: [photo] },
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as DragEvent)
    expect(Notice.shown.at(-1)).toContain(words)
    expect(Notice.shown.at(-1)?.startsWith('Added')).toBe(written)
    // Saved either way: a picture handed over is never thrown away.
    expect(app.vault.getFiles().some((file) => file.path.endsWith('sample.png'))).toBe(true)
  })
})

it('writes good files once in selection order even when one fails', async () => {
  useVault([{ path: 'example.md', content: '' }])
  const files = ['first.png', 'broken.png', 'last.png'].map((name) => {
    const file = new File(['sample'], name, { type: 'image/png' })
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => {
        if (name === 'broken.png') throw new Error('Unreadable')
        return new TextEncoder().encode('sample').buffer
      },
    })
    return file
  })
  const addImages = vi.fn(() => true)
  const gallery = { filePath: 'example.md', addImages } as unknown as Gallery
  const imports = useGalleryImports({ gallery }, ref(null))
  const event = { target: { files, value: 'sample' } } as unknown as Event
  await Promise.all([imports.onFilesSelected(event), imports.onFilesSelected(event)])
  expect(addImages).toHaveBeenCalledExactlyOnceWith([
    'Attachments/first.png',
    'Attachments/last.png',
  ])
  expect(Notice.shown.some((notice) => notice.includes('broken.png'))).toBe(true)
})
