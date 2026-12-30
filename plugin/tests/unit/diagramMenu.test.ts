import { effectScope } from 'vue'
import { Menu } from 'obsidian'
import { Window as TestWindow } from 'happy-dom'
import { useDiagramMenu } from '@/mermaid/diagramMenu'
import { describe, expect, it, vi } from 'vitest'
import { exportPixels } from '@/mermaid/diagramExport'
import { diagramFilename, diagramMenuGroups } from '@/mermaid/diagramMenuModel'

describe('drawing export menu', () => {
  it('anchors a keyboard click to its button in another window', async () => {
    const popout = new TestWindow()
    const button = popout.document.createElement('button')
    popout.document.body.append(button)
    const element = button as unknown as HTMLElement
    // Happy DOM shares constructors across Window instances. Simulate the opener realm.
    vi.stubGlobal('Element', class OpenerElement {})
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(30, 40, 20, 10))
    const show = vi.spyOn(Menu.prototype, 'showAtPosition')
    const scope = effectScope()
    try {
      const menu = scope.run(() =>
        useDiagramMenu(
          () => element,
          () => ({ source: 'Sample', sourcePath: '' })
        )
      )
      element.addEventListener('click', menu!.open)
      button.dispatchEvent(new popout.MouseEvent('click', { detail: 0 }))
      await vi.waitFor(() =>
        expect(show).toHaveBeenCalledWith({ x: 30, y: 50 }, element.ownerDocument)
      )
    } finally {
      scope.stop()
      vi.unstubAllGlobals()
      show.mockRestore()
      await popout.happyDOM.close()
    }
  })

  it('orders image, SVG and source actions and omits unavailable formats', () => {
    expect(diagramMenuGroups(true, true)).toEqual([
      ['copyImage', 'saveImage', 'saveVault'],
      ['copySvg', 'saveSvg'],
      ['copySource'],
    ])
    expect(diagramMenuGroups(true, false)).toEqual([
      ['copyImage', 'saveImage', 'saveVault'],
      ['copySource'],
    ])
    expect(diagramMenuGroups(false, false)).toEqual([['copySource']])
  })

  it('keeps the aspect ratio when a 2x image would exceed the canvas limit', () => {
    expect(exportPixels({ width: 400, height: 200 })).toEqual({ width: 800, height: 400 })
    expect(exportPixels({ width: 8192, height: 2048 })).toEqual({ width: 4096, height: 1024 })
  })

  it('uses a safe title or the note basename', () => {
    expect(diagramFilename('Plot: x/y?', 'Folder/Example.md', 'svg')).toBe('Plot- x-y.svg')
    expect(diagramFilename('...', 'Folder/Example.md', 'png')).toBe('Example diagram.png')
    expect(diagramFilename('', '', 'png')).toBe('diagram.png')
  })
})
