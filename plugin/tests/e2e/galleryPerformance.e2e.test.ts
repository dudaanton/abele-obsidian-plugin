/** A disposable 12 MP photo note, measured after fixture generation has finished. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { evalAsync } from './helpers/githubLive'
import { hasTestApi, isObsidianRunning, enterPhone, reloadApp } from './helpers/obsidianCli'

const DIR = 'Gallery performance fixture'
const NOTE = `${DIR}/Photos.md`
const available = isObsidianRunning() && hasTestApi()

type Result = {
  longTaskMs: number
  interactiveMs: number
  decodeMs: number
  heapMB: number
  pictures: number
  mountedPictures: number
  hiddenDecoded: number
  largestNaturalWidth: number
}

const measure = (): Result =>
  evalAsync<Result>(
    `(async () => {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const tasks = []
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) tasks.push(entry.duration)
  })
  observer.observe({ entryTypes: ['longtask'] })
  const start = performance.now()
  const file = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)})
  const leaf = app.workspace.getLeaf(false)
  await leaf.setViewState({ type: 'markdown', state: { file: file.path, mode: 'preview', source: false }, active: true })
  app.workspace.revealLeaf(leaf)
  // A leaf can retain both editor and reading renders; the hidden copy has no layout box.
  const allGalleries = () => Array.from(leaf.view.containerEl.querySelectorAll('.abele-gallery'))
  const isVisible = el => {
    const rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }
  let galleries = []
  let pictures = []
  for (const deadline = Date.now() + 15000; Date.now() < deadline;) {
    galleries = allGalleries().filter(isVisible)
    pictures = galleries.flatMap(gallery => Array.from(gallery.querySelectorAll('img.abele-gallery__image')))
    if (galleries.length === 2 && pictures.length === 10) break
    await wait(50)
  }
  if (galleries.length !== 2 || pictures.length !== 10)
    throw Error('Expected two visible galleries with ten pictures; saw ' + galleries.length
      + ' galleries and ' + pictures.length + ' pictures of '
      + allGalleries().length + ' mounted galleries')
  let decodeMs = 0
  for (const gallery of galleries) {
    const local = Array.from(gallery.querySelectorAll('img.abele-gallery__image'))
    for (const img of local) {
      img.scrollIntoView({ block: 'center' })
      for (const deadline = Date.now() + 15000; Date.now() < deadline;) {
        if (img.currentSrc && img.complete && img.naturalWidth > 0) break
        const bounds = img.getBoundingClientRect()
        if (bounds.bottom <= 0 || bounds.top >= window.innerHeight)
          img.scrollIntoView({ block: 'center' })
        await wait(50)
      }
      if (!img.currentSrc || !img.naturalWidth)
        throw Error('Gallery image did not load: src=' + img.getAttribute('src')
          + ', stage=' + img.dataset.galleryStage
          + ', complete=' + img.complete
          + ', index=' + img.closest('[data-gallery-index]')?.getAttribute('data-gallery-index')
          + ', connected=' + img.isConnected
          + ', bounds=' + ['x', 'y', 'width', 'height'].map(key => img.getBoundingClientRect()[key]).join(','))
      const decodeStart = performance.now()
      await img.decode()
      decodeMs += performance.now() - decodeStart
      await wait(50)
    }
  }
  const interactiveMs = performance.now() - start
  await wait(100)
  const hiddenPictures = allGalleries().filter(gallery => !isVisible(gallery))
    .flatMap(gallery => Array.from(gallery.querySelectorAll('img.abele-gallery__image')))
  observer.disconnect()
  return {
    longTaskMs: Math.round(tasks.reduce((sum, ms) => sum + ms, 0)),
    interactiveMs: Math.round(interactiveMs),
    decodeMs: Math.round(decodeMs),
    heapMB: Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576),
    pictures: pictures.length,
    mountedPictures: allGalleries().flatMap(gallery => Array.from(gallery.querySelectorAll('img.abele-gallery__image'))).length,
    hiddenDecoded: hiddenPictures.filter(img => img.currentSrc && img.naturalWidth > 0).length,
    largestNaturalWidth: Math.max(...pictures.map(img => img.naturalWidth)),
  }
})()`,
    45_000
  )

describe.skipIf(!available)('large galleries', () => {
  beforeAll(() => {
    evalAsync(
      `(async () => {
      const old = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
      if (old) await app.vault.delete(old, true)
      await app.vault.createFolder(${JSON.stringify(DIR)})
      const lines = ['# Synthetic photos', '', '::abele-gallery::']
      const canvas = document.createElement('canvas')
      canvas.width = 4032; canvas.height = 3024
      const context = canvas.getContext('2d')
      const pixels = context.createImageData(4032, 3024)
      let seed = 1
      for (let p = 0; p < pixels.data.length; p += 4) {
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0
        pixels.data[p] = seed & 255
        pixels.data[p + 1] = (seed >>> 8) & 255
        pixels.data[p + 2] = (seed >>> 16) & 255
        pixels.data[p + 3] = 255
      }
      context.putImageData(pixels, 0, 0)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.55))
      if (!blob || blob.type !== 'image/jpeg') throw Error('JPEG fixture encoding failed')
      const bytes = await blob.arrayBuffer()
      for (let i = 0; i < 10; i++) {
        if (i === 5) lines.push('', 'Between galleries.', '', '::abele-gallery::')
        const path = ${JSON.stringify(DIR)} + '/sample-' + i + '.jpg'
        const source = new Uint8Array(bytes)
        const distinct = new Uint8Array(source.length + 6)
        distinct.set(source.subarray(0, 2))
        distinct.set([255, 254, 0, 4, i, 0], 2)
        distinct.set(source.subarray(2), 8)
        if (i === 0) {
          const image = new Image()
          const address = URL.createObjectURL(new Blob([distinct], { type: 'image/jpeg' }))
          try {
            image.src = address
            await image.decode()
            if (image.naturalWidth !== 4032 || image.naturalHeight !== 3024)
              throw Error('JPEG fixture dimensions changed')
          } finally {
            URL.revokeObjectURL(address)
          }
        }
        await app.vault.createBinary(path, distinct.buffer)
        lines.push('![[sample-' + i + '.jpg]]')
      }
      lines.push('', 'After the galleries.')
      await app.vault.create(${JSON.stringify(NOTE)}, lines.join('\\n'))
      return { size: bytes.byteLength }
    })()`,
      45_000
    )
  }, 120_000)

  afterAll(() => {
    evalAsync(`(async () => {
      for (const leaf of app.workspace.getLeavesOfType('markdown'))
        if (leaf.view.file?.path.startsWith(${JSON.stringify(DIR + '/')})) leaf.detach()
      const folder = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
      if (folder) await app.vault.delete(folder, true)
      return { ok: true }
    })()`)
  })

  it('keeps opening and scrolling within the long-task budget', () => {
    const result = measure()
    console.info('gallery performance desktop', result)
    expect(result.pictures).toBe(10)
    expect(result.hiddenDecoded).toBe(0)
    expect(result.largestNaturalWidth).toBeLessThanOrEqual(1024)
    expect(result.longTaskMs).toBeLessThan(800)
  }, 90_000)

  it('keeps phone emulation within the long-task budget', async () => {
    await enterPhone()
    try {
      const result = measure()
      console.info('gallery performance phone emulation', result)
      expect(result.pictures).toBe(10)
      expect(result.largestNaturalWidth).toBeLessThanOrEqual(1024)
      expect(result.longTaskMs).toBeLessThan(800)
    } finally {
      await reloadApp('app.emulateMobile(false)')
    }
  }, 120_000)
})
