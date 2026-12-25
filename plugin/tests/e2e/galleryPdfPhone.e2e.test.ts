/** The export's markdown print pass without desktop-only native PDF APIs. */
import { describe, expect, it } from 'vitest'
import { evalAsync } from './helpers/githubLive'
import { hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { proveGalleryVideo } from './helpers/galleryVideo'
import { shotDir } from './helpers/shots'

targets('desktop', 'phone')

const available = isObsidianRunning() && hasTestApi()
const SHOTS = shotDir('gallery-pdf-phone')

describe.skipIf(!available)('gallery print rendering on a phone', () => {
  it('loads every image and preserves all four layouts before capture', async () => {
    const probe = async () => {
      const result = evalAsync<{
        loaded: boolean
        grid: boolean
        columns: number
        stacked: boolean[]
      }>(
        String.raw`(async () => {
        const folder = 'Sample gallery print phone'
        if (app.vault.getAbstractFileByPath(folder)) throw new Error('Synthetic fixture already exists')
        const api = window.__abeleTest.rendering
        const config = window.__abeleTest.AbeleConfig.getInstance()
        const before = config.pdfIncludeHeaderFooter
        let owner, root
        await app.vault.createFolder(folder)
        try {
          const canvas = document.createElement('canvas')
          canvas.width = 180; canvas.height = 100
          const ctx = canvas.getContext('2d')
          for (const [name, color] of [['first', '#28784a'], ['middle', '#c85030'], ['last', '#3050a0']]) {
            ctx.fillStyle = color; ctx.fillRect(0, 0, canvas.width, canvas.height)
            ctx.fillStyle = '#ffffff'; ctx.fillRect(60, 30, 60, 40)
            const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), ch => ch.charCodeAt(0))
            await app.vault.createBinary(folder + '/' + name + '.png', bytes.buffer)
          }
          const body = ['grid', 'masonry', 'column', 'slider'].flatMap(layout => [
            '## ' + layout,
            '::abele-gallery{layout=' + layout + '}::',
            ['first', 'middle', 'last'].map(name => '![[' + folder + '/' + name + '.png]]').join('\n')
          ]).join('\n\n')
          await app.vault.create(folder + '/sample.md', body)
          config.pdfIncludeHeaderFooter = false
          owner = new api.Component(); owner.load()
          root = document.body.createDiv('print')
          root.style.cssText = 'position:fixed;inset:0;z-index:99999;overflow:auto;background:var(--background-primary);padding:16px'
          const content = root.createDiv('markdown-rendered')
          await api.MarkdownRenderer.render(app, body, content, folder + '/sample.md', owner)
          const galleries = [...root.querySelectorAll('.abele-print-gallery')]
          if (galleries.length !== 4) throw new Error('The print pass did not render all four galleries')
          const images = gallery => [...gallery.querySelectorAll('img')]
          const loaded = galleries.every(g => images(g).length === 3 && images(g).every(img => img.complete && img.naturalWidth > 0))
          const bounds = gallery => images(gallery).map(img => img.getBoundingClientRect())
          const b = bounds(galleries[0])
          const grid = b[1].left > b[0].left && Math.abs(b[1].top - b[0].top) < 1
          const columns = Number(getComputedStyle(galleries[1].firstElementChild).columnCount)
          const stacked = galleries.slice(2).map(g => {
            const boxes = bounds(g)
            return boxes.slice(1).every((box, i) => box.top >= boxes[i].bottom && Math.abs(box.left - boxes[i].left) < 1)
          })
          for (const gallery of galleries) {
            gallery.scrollIntoView()
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const path = ${JSON.stringify(SHOTS)} + '/' + gallery.dataset.layout + '.png'
            if (${onPhone()}) await window.__e2eHost.shot(path)
            else {
              const remote = require('@electron/remote'), fs = require('fs')
              fs.mkdirSync(${JSON.stringify(SHOTS)}, {recursive:true})
              fs.writeFileSync(path, (await remote.getCurrentWebContents().capturePage()).toPNG())
            }
          }
          return {loaded, grid, columns, stacked}
        } finally {
          root?.remove(); owner?.unload()
          config.pdfIncludeHeaderFooter = before
          const made = app.vault.getAbstractFileByPath(folder)
          if (made) await app.vault.delete(made, true)
        }
      })()`,
        120_000
      )
      expect(result.loaded).toBe(true)
      expect(result.grid).toBe(true)
      expect(result.columns).toBe(2)
      expect(result.stacked).toEqual([true, true])
    }
    if (onPhone()) await probe()
    else await withEmulatedPhone(probe)
  }, 180_000)
})

describe.skipIf(!available)('remote gallery video on a phone', () => {
  it.each([true, false])(
    'plays an extensionless video with an explicit mark: %s',
    async (marked) => {
      const probe = () => proveGalleryVideo(marked, 'preview')
      if (onPhone()) await probe()
      else await withEmulatedPhone(probe)
    },
    120_000
  )
})
