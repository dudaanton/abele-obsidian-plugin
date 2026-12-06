import { describe, expect, it, vi } from 'vitest'
import { Gallery } from '@/entities/Gallery'
import { findGalleryBlocks } from '@/helpers/galleryUtils'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { editorInfoField, editorLivePreviewField, TFile } from 'obsidian'
import { galleryExtensions } from '@/editor/GalleryPlugin'

const editor = vi.hoisted(() => ({ getValue: vi.fn(), replaceRange: vi.fn(), setValue: vi.fn() }))
const galleries = vi.hoisted(() => ({ value: [] as Gallery[] }))
vi.mock('@/helpers/vaultUtils', () => ({ getEditorForFile: () => editor }))
vi.mock('@/helpers/vueUtils', () => {
  let id = 0
  return { genid: () => `sample-gallery-${id++}` }
})
vi.mock('@/stores/GlobalStore', () => ({
  GlobalStore: { getInstance: () => ({ galleriesContainers: galleries }) },
}))
vi.mock('@/helpers/vaultUrl', () => ({ vaultUrl: vi.fn() }))
vi.mock('@/sync/external/fileAccess', () => ({ externalLinkPath: vi.fn() }))

describe('gallery action targeting', () => {
  for (const focused of [false, true]) {
    it(`uses the live CodeMirror widget position with focused header ${focused}`, () => {
      galleries.value = []
      const doc =
        'Intro\n::abele-gallery::\n![[sample.png]]\n\nBetween\n::abele-gallery::\n![[sample.png]]\n\nEnd'
      const file = new TFile()
      file.path = 'sample.md'
      const state = EditorState.create({
        doc,
        selection: { anchor: focused ? doc.lastIndexOf('::abele-gallery::') + 3 : 0 },
        extensions: [
          editorLivePreviewField.init(() => true),
          editorInfoField.init(() => ({ file })),
          galleryExtensions,
        ],
      })
      const view = new EditorView({ parent: document.body, state })
      try {
        editor.getValue.mockImplementation(() => view.state.doc.toString())
        editor.replaceRange.mockClear()
        expect(galleries.value).toHaveLength(2)
        galleries.value[1].addImage('added.png')
        expect(editor.replaceRange.mock.calls[0][1].line).toBe(6)
        view.dispatch({ changes: { from: 0, insert: 'Above\n\n' } })
        editor.replaceRange.mockClear()
        expect(galleries.value).toHaveLength(2)
        galleries.value[1].addImage('added.png')
        expect(editor.replaceRange.mock.calls[0][1].line).toBe(8)
      } finally {
        view.destroy()
      }
    })
  }
  for (const images of [[], ['![[sample.png]]'], ['![[sample.png]]', '![[other.png]]']]) {
    for (const action of [
      'add',
      'batch',
      'remove',
      'caption',
      'move',
      'layout',
      'height',
      'bg',
      'header',
      'block',
    ]) {
      it(`${action} targets the second gallery with ${images.length} images`, () => {
        const lines = [
          '::abele-gallery::',
          '![[sample.png]]',
          '![[other.png]]',
          '',
          '::abele-gallery::',
          ...images,
          '',
          'End',
        ]
        editor.getValue.mockReturnValue(lines.join('\n'))
        editor.replaceRange.mockClear()
        editor.setValue.mockClear()
        const block = findGalleryBlocks(lines)[1]
        const gallery = new Gallery({
          file: null,
          sourcePath: 'sample.md',
          images: block.images,
          layout: block.layout,
          height: block.height,
          bg: block.bg,
          resolveHeaderLine: () => 4,
        })
        switch (action) {
          case 'add':
            gallery.addImage('added.png')
            break
          case 'batch':
            gallery.addImages(['added.png', 'another.png'])
            break
          case 'remove':
            gallery.removeImage(0)
            break
          case 'caption':
            gallery.updateDescription(0, 'Caption')
            break
          case 'move':
            gallery.moveImage(0, 1)
            break
          case 'layout':
            gallery.setLayout('slider')
            break
          case 'height':
            gallery.setHeight(200)
            break
          case 'bg':
            gallery.setBg(false)
            break
          case 'header':
            gallery.removeHeaderOnly()
            break
          case 'block':
            gallery.removeBlock()
            break
        }
        if (editor.replaceRange.mock.calls.length) {
          const [, from, to] = editor.replaceRange.mock.calls[0]
          if (action === 'header' && images.length === 0) {
            // Deleting an empty header also removes its preceding boundary newline.
            expect(from).toEqual({ line: 3, ch: 0 })
            expect(to).toEqual({ line: 4, ch: lines[4].length })
          } else {
            expect(from.line).toBeGreaterThanOrEqual(4)
          }
        } else if (editor.setValue.mock.calls.length) {
          expect(editor.setValue.mock.calls[0][0].split('\n').slice(0, 4)).toEqual(
            lines.slice(0, 4)
          )
        } else {
          expect(images.length).toBeLessThan(action === 'move' ? 2 : 1)
        }
      })
    }
  }

  it('resolves the third identical gallery again after lines are inserted above it', () => {
    let headerLine = 4
    const gallery = new Gallery({
      file: null,
      images: [],
      layout: 'grid',
      height: 400,
      bg: true,
      resolveHeaderLine: () => headerLine,
    })
    editor.getValue.mockReturnValue('::abele-gallery::\n\n::abele-gallery::\n\n::abele-gallery::')
    editor.replaceRange.mockClear()
    gallery.addImage('first.png')
    expect(editor.replaceRange.mock.calls[0][1].line).toBe(4)
    headerLine = 6
    editor.getValue.mockReturnValue(
      'Intro\n\n::abele-gallery::\n\n::abele-gallery::\n\n::abele-gallery::\n![[first.png]]'
    )
    gallery.addImages(['second.png'])
    expect(editor.replaceRange.mock.calls[1][1].line).toBe(7)
  })

  it('does not redirect a detached widget to a matching gallery', () => {
    const gallery = new Gallery({
      file: null,
      images: [],
      layout: 'grid',
      height: 400,
      bg: true,
      resolveHeaderLine: () => null,
    })
    editor.getValue.mockReturnValue('::abele-gallery::')
    editor.replaceRange.mockClear()
    gallery.addImage('sample.png')
    expect(editor.replaceRange).not.toHaveBeenCalled()
  })

  it('keeps content fallback for a single gallery and rejects ambiguous matches', () => {
    const gallery = new Gallery({ file: null, images: [], layout: 'grid', height: 400, bg: true })
    editor.getValue.mockReturnValue('::abele-gallery{height=200}::\n\n::abele-gallery::')
    editor.replaceRange.mockClear()
    gallery.addImage('sample.png')
    expect(editor.replaceRange.mock.calls[0][1].line).toBe(2)
    editor.getValue.mockReturnValue('::abele-gallery::\n\n::abele-gallery::')
    editor.replaceRange.mockClear()
    gallery.addImage('sample.png')
    expect(editor.replaceRange).not.toHaveBeenCalled()
  })
})
