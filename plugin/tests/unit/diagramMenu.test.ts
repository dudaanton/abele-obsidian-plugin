import { describe, expect, it } from 'vitest'
import { exportPixels } from '@/mermaid/diagramExport'
import { diagramFilename, diagramMenuGroups } from '@/mermaid/diagramMenuModel'

describe('drawing export menu', () => {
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
