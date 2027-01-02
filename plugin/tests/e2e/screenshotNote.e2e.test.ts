import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'
import {
  enterPhone,
  evalLong,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { shotDir } from './helpers/shots'
import { onPhone } from './helpers/target'

const shots = shotDir('abele-note-screenshot')

function solidBitmap(red: number, green: number, blue: number) {
  const size = 48
  const image = Buffer.alloc(54 + size * size * 3)
  image.write('BM')
  image.writeUInt32LE(image.length, 2)
  image.writeUInt32LE(54, 10)
  image.writeUInt32LE(40, 14)
  image.writeInt32LE(size, 18)
  image.writeInt32LE(size, 22)
  image.writeUInt16LE(1, 26)
  image.writeUInt16LE(24, 28)
  image.fill(Buffer.from([blue, green, red]), 54)
  return image
}

async function verify(fallback: boolean, popout = false, late = false, deferred = false) {
  const cover = [26, 160, 96]
  const gallery = [221, 100, 34]
  const server = createServer((request, response) => {
    const color = request.url === '/cover.bmp' ? cover : gallery
    response.writeHead(200, { 'Content-Type': 'image/bmp' })
    response.end(solidBitmap(color[0], color[1], color[2]))
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing fixture address')
    const base = 'http://127.0.0.1:' + address.port
    const path = 'Sample mosaic capture.md'
    const note = [
      '---',
      'cover: ' + base + '/cover.bmp',
      'screenshot-groups:',
      '  - "[[Sample Arboretum|Arboretum]]"',
      'description: ' + 'An illustrated inventory of sample tiles. '.repeat(5),
      '---',
      '',
      ...Array.from({ length: 28 }, (_, i) => 'Sample inventory entry ' + (i + 1) + '.\n'),
      '::abele-gallery::',
      '![](' + base + '/gallery.bmp)',
      '',
    ].join('\n')
    const result = JSON.parse(
      await evalLong(
        '(async () => {' +
          SCRIPT +
          '\nreturn run(' +
          JSON.stringify({ fallback, popout, late, deferred, path, note, shots, cover, gallery }) +
          ')\n})()'
      )
    )
    expect(result.error).toBeUndefined()
    for (const [phase, shot] of Object.entries<{ legacyError?: string; layout?: unknown }>({
      top: result.top,
      scrolled: result.scrolled,
    })) {
      if (shot.legacyError) console.info('Original clone failed at ' + phase, shot.legacyError)
      if (shot.layout) console.info('Screenshot layout ' + phase, JSON.stringify(shot.layout))
    }
    if (popout) expect(result.top.overlayColor).toBeGreaterThan(30)
    expect(result.top.color).toBeGreaterThan(30)
    expect(result.scrolled.color).toBeGreaterThan(30)
    if (!late && !deferred) {
      expect(result.scrolled.galleryOffset).toBeLessThanOrEqual(3)
      expect(result.scrolled.visibleTextLines).toBeGreaterThan(0)
      expect(result.scrolled.missingTextLines).toBe(0)
      console.info('Scrolled header controls on screen and in capture', result.scrolled.header)
      if (fallback) {
        expect(result.scrolled.header.length).toBeGreaterThanOrEqual(3)
        for (const control of result.scrolled.header) expect(control.match).toBeGreaterThan(0.55)
        expect(result.top.ellipsisMatch).toBeGreaterThan(0.55)
      }
    }
    expect(result.top.missingInk).toBeLessThan(12)
    expect(result.top.clampMismatch).toBeLessThan(0.12)
    expect(result.top.edgeMismatch).toBeLessThan(0.15)
    if (!late && !deferred) expect(result.scrolled.scroll).toBeGreaterThan(0)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

function browserScript() {
  async function run(options: any) {
    const host = window as any
    const app = host.app
    const api = host.__abeleTest
    const cfg = api.AbeleConfig.getInstance()
    const widgets = cfg.propertyWidgets
    const groups = cfg.groupProperties
    const properties = app.vault.getConfig('propertiesInDocument')
    const previousLeaf = app.workspace.activeLeaf
    const fs = host.require('fs')
    const remote = host.require('@electron/remote')
    const file = await app.vault.create(options.path, options.note)
    let tab: any
    let overlay: HTMLElement | undefined
    const attachments = new Set<any>()
    try {
      cfg.propertyWidgets = true
      cfg.groupProperties = [...(groups ?? []), 'screenshot-groups']
      app.vault.setConfig('propertiesInDocument', 'visible')
      await cfg.saveSettings()
      // Kept in the emitted scope alongside this function.
      tab = createTab(app.workspace, options.popout ? 'window' : 'tab')
      await tab.setViewState({
        type: 'markdown',
        state: { file: file.path, mode: 'preview' },
        active: true,
      })
      await app.workspace.revealLeaf(tab)
      const root = tab.view.containerEl as HTMLElement
      const doc = root.ownerDocument
      const win = doc.defaultView!
      if (options.popout && doc === document) throw new Error('Fixture did not open a popout')
      const captureRemote = options.popout ? (win as any).require('@electron/remote') : remote
      if (
        options.popout &&
        captureRemote.getCurrentWebContents().id === remote.getCurrentWebContents().id
      ) {
        throw new Error('Popout and main window resolved to the same web contents')
      }
      const scope = new api.ScopeResolver()
      scope.addFile(file.path)
      let lateRect: any
      let lateCoverBox: DOMRect | undefined
      const tool = api.createScreenshotTool(
        options.fallback
          ? api.captureScreenshotClone
          : options.late || options.deferred
            ? (el: HTMLElement, rect: any, signal?: AbortSignal) => {
                lateRect = rect
                lateCoverBox = el
                  .querySelector('[data-property-key="cover"] img')
                  ?.getBoundingClientRect()
                return api.captureVisible(el, rect, signal)
              }
            : undefined
      )
      async function need<T>(find: () => T | undefined): Promise<T> {
        const until = Date.now() + 10000
        while (Date.now() < until) {
          const found = find()
          if (found) return found
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        throw new Error('Screenshot fixture did not render')
      }
      const loaded = (selector: string) =>
        need(() =>
          Array.from(root.querySelectorAll<HTMLImageElement>(selector)).find(
            (img) => img.complete && img.naturalWidth > 0
          )
        )
      const scroller = await need(
        () => root.querySelector<HTMLElement>('.markdown-preview-view') ?? undefined
      )
      const cover = await loaded('[data-property-key="cover"] img')
      const pill = await need(
        () =>
          root.querySelector<HTMLElement>(
            '[data-property-key="screenshot-groups"] .multi-select-pill-content'
          ) ?? undefined
      )
      const metadata = await need(
        () => root.querySelector<HTMLElement>('.metadata-container') ?? undefined
      )
      const description = doc.createElement('p')
      description.textContent =
        'A sample mosaic assembled from small glazed tiles of different shapes.'
      Object.assign(description.style, {
        display: '-webkit-box',
        webkitBoxOrient: 'vertical',
        webkitLineClamp: '1',
        width: '160.5px',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      })
      metadata.after(description)
      function inspectClone(clone: HTMLElement, clones: Map<Element, Element>) {
        const mount = doc.createElement('div')
        mount.style.cssText =
          'position:fixed;left:-20000px;top:0;visibility:hidden;contain:layout;pointer-events:none'
        const shadow = mount.attachShadow({ mode: 'closed' })
        shadow.append(clone)
        doc.body.append(mount)
        try {
          function measure(element: Element | undefined | null, base: Element) {
            if (!element) return null
            const css = win.getComputedStyle(element)
            const rect = element.getBoundingClientRect()
            const origin = base.getBoundingClientRect()
            return {
              tag: element.tagName,
              class: element.getAttribute('class'),
              display: css.display,
              margin: [css.marginTop, css.marginRight, css.marginBottom, css.marginLeft],
              height: css.height,
              position: css.position,
              zIndex: css.zIndex,
              opacity: css.opacity,
              overflow: [css.overflowX, css.overflowY],
              scroll: [element.scrollLeft, element.scrollTop],
              rect: {
                left: rect.left - origin.left,
                top: rect.top - origin.top,
                bottom: rect.bottom - origin.top,
                width: rect.width,
              },
            }
          }
          const pair = (element: Element | null) => ({
            source: measure(element, root),
            clone: measure(element ? clones.get(element) : null, clone),
          })
          return {
            paragraph: pair(description),
            parent: pair(description.parentElement),
            next: pair(description.nextElementSibling),
            nextBlock: pair(description.nextElementSibling?.firstElementChild ?? null),
            header: Array.from(root.querySelectorAll('.view-header, svg'))
              .filter((element) => {
                if (element.closest('.view-header')) return true
                const box = element.getBoundingClientRect()
                const bounds = root.getBoundingClientRect()
                return (
                  box.width >= 12 &&
                  box.height >= 12 &&
                  box.top >= bounds.top &&
                  box.bottom < bounds.top + 110 &&
                  (box.right < bounds.left + 70 || box.left > bounds.right - 100)
                )
              })
              .map((element) => {
                const chain = []
                for (let node: Element | null = element; node; node = node.parentElement) {
                  chain.push(pair(node))
                  if (node === root) break
                }
                return chain
              }),
          }
        } finally {
          clone.remove()
          mount.remove()
        }
      }

      fs.mkdirSync(options.shots, { recursive: true })

      if (options.popout) {
        // This sits outside the captured leaf. Only native pixels can include it.
        overlay = doc.createElement('div')
        const bounds = root.getBoundingClientRect()
        Object.assign(overlay.style, {
          position: 'fixed',
          left: bounds.right - 28 + 'px',
          top: bounds.top + 8 + 'px',
          width: '16px',
          height: '16px',
          backgroundColor: 'rgb(225, 15, 180)',
          zIndex: '2147483647',
          pointerEvents: 'none',
        })
        doc.body.append(overlay)
      }

      async function sample(name: string, image: HTMLElement, color: number[], inspect: boolean) {
        if (inspect) {
          // Commit layout first, then let the compositor paint the inserted fixture and scroll.
          root.getBoundingClientRect()
          await new Promise<void>((resolve) =>
            win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve()))
          )
        }
        const bounds = root.getBoundingClientRect()
        let rect = {
          x: Math.round(Math.max(0, bounds.left)),
          y: Math.round(Math.max(0, bounds.top)),
          width: Math.round(Math.min(win.innerWidth, bounds.right) - Math.max(0, bounds.left)),
          height: Math.round(Math.min(win.innerHeight, bounds.bottom) - Math.max(0, bounds.top)),
        }
        const prefix =
          options.shots +
          '/' +
          (options.fallback ? 'phone-clone-' : options.popout ? 'popout-' : 'desktop-') +
          name
        const reference = inspect
          ? (await captureRemote.getCurrentWebContents().capturePage(rect)).toDataURL()
          : ''
        let legacyError: string | undefined
        if (options.fallback) {
          // Capture the same viewport with the original clone options before the corrected shot.
          try {
            const legacy = await api.slideImageRenderer.toPng(root, {
              width: rect.width,
              height: rect.height,
            })
            fs.writeFileSync(
              prefix + '-legacy.png',
              host.Buffer.from(legacy.split(',')[1], 'base64')
            )
          } catch (error) {
            legacyError = String(error)
          }
        }
        const renderer = api.slideImageRenderer
        const toPng = renderer.toPng
        let layout: ReturnType<typeof inspectClone> | undefined
        if (options.fallback) {
          const clones = new Map<Element, Element>()
          renderer.toPng = (element: HTMLElement, settings: any) =>
            toPng.call(renderer, element, {
              ...settings,
              adjustClonedNode(source: Element, clone: Element, after: boolean) {
                settings.adjustClonedNode?.(source, clone, after)
                if (after) clones.set(source, clone)
              },
              async onclone(clone: HTMLElement) {
                await settings.onclone?.(clone)
                layout = inspectClone(clone, clones)
              },
            })
        }
        const result = await (async () => {
          try {
            return await tool.execute(name, { path: file.path }, undefined, { app, scope })
          } finally {
            if (options.fallback) renderer.toPng = toPng
          }
        })()
        if (options.late || options.deferred) rect = lateRect
        const saved = result.content[0].text
          .replace(/^Screenshot saved: /, '')
          .split(' (visible area')[0]
          .replace(/ \(redrawn\)$/, '')
        const attachment = app.vault.getAbstractFileByPath(saved)
        if (attachment) attachments.add(attachment)
        if (!options.fallback && result.content[0].text.endsWith(' (redrawn)')) {
          throw new Error('Expected native pixels but screenshot used the redraw fallback')
        }
        const png = result.injectMessages[0].content[1].image_url.url
        fs.writeFileSync(prefix + '.png', host.Buffer.from(png.split(',')[1], 'base64'))
        async function pixels(url: string) {
          const img = new Image()
          img.src = url
          await img.decode()
          const canvas = document.createElement('canvas')
          canvas.width = rect.width
          canvas.height = rect.height
          const ctx = canvas.getContext('2d')!
          ctx.drawImage(img, 0, 0, rect.width, rect.height)
          return ctx.getImageData(0, 0, rect.width, rect.height).data
        }
        const actual = await pixels(png)
        function scan(
          box: DOMRect | { left: number; right: number; top: number; bottom: number },
          test: (offset: number) => boolean
        ) {
          let count = 0
          let total = 0
          for (
            let y = Math.max(0, Math.ceil(box.top - rect.y));
            y < Math.min(rect.height, box.bottom - rect.y);
            y++
          ) {
            for (
              let x = Math.max(0, Math.ceil(box.left - rect.x));
              x < Math.min(rect.width, box.right - rect.x);
              x++
            ) {
              total++
              if (test((y * rect.width + x) * 4)) count++
            }
          }
          return { count, total }
        }
        const isColor = (data: Uint8ClampedArray, i: number) =>
          color.every((channel, c) => Math.abs(data[i + c] - channel) <= 5)
        const colored = scan(lateCoverBox ?? image.getBoundingClientRect(), (i) =>
          isColor(actual, i)
        )
        let galleryOffset = 0
        let visibleTextLines = 0
        let missingTextLines = 0
        let header: { reference: number; match: number }[] = []
        let ellipsisMatch = 0
        let missingInk = 0
        let edgeMismatch = 0
        let clampMismatch = 0
        if (reference) {
          fs.writeFileSync(
            prefix + '-reference.png',
            host.Buffer.from(reference.split(',')[1], 'base64')
          )
          const expected = await pixels(reference)
          const differs = (i: number) =>
            [0, 1, 2].some((c) => Math.abs(actual[i + c] - expected[i + c]) > 75)
          const ink = (data: Uint8ClampedArray, i: number) =>
            data[i + 3] > 200 && Math.max(data[i], data[i + 1], data[i + 2]) < 160
          const matchingInk = (box: Parameters<typeof scan>[0]) => {
            const reference = scan(box, (i) => ink(expected, i)).count
            return {
              reference,
              match: reference
                ? scan(box, (i) => ink(expected, i) && ink(actual, i)).count / reference
                : 0,
            }
          }
          if (name === 'scrolled') {
            const colorBounds = (data: Uint8ClampedArray) => {
              const box = [rect.width, rect.height, -1, -1]
              for (let y = 0; y < rect.height; y++) {
                for (let x = 0; x < rect.width; x++) {
                  if (!isColor(data, (y * rect.width + x) * 4)) continue
                  box[0] = Math.min(box[0], x)
                  box[1] = Math.min(box[1], y)
                  box[2] = Math.max(box[2], x)
                  box[3] = Math.max(box[3], y)
                }
              }
              return box
            }
            const expectedBox = colorBounds(expected)
            galleryOffset = Math.max(
              ...colorBounds(actual).map((edge, i) => Math.abs(edge - expectedBox[i]))
            )
            for (const paragraph of root.querySelectorAll('p')) {
              if (!paragraph.textContent?.startsWith('Sample inventory entry ')) continue
              const range = doc.createRange()
              range.selectNodeContents(paragraph)
              const box = range.getBoundingClientRect()
              const referenceInk = scan(box, (i) => ink(expected, i)).count
              if (referenceInk < 30) continue
              visibleTextLines++
              if (scan(box, (i) => ink(actual, i)).count < referenceInk / 2) missingTextLines++
            }
            // On the phone, use the actual glyph boxes in the upper corners. The floating
            // controls need not be descendants of a desktop .view-header .clickable-icon.
            header = Array.from(root.querySelectorAll('svg'))
              .map((svg) => svg.getBoundingClientRect())
              .filter(
                (box) =>
                  box.width >= 12 &&
                  box.height >= 12 &&
                  box.top >= rect.y &&
                  box.bottom < rect.y + 110 &&
                  (box.right < rect.x + 70 || box.left > rect.x + rect.width - 100)
              )
              .map(matchingInk)
              .filter((control) => control.reference > 10)
          } else {
            const clamp = scan(description.getBoundingClientRect(), differs)
            clampMismatch = clamp.total ? clamp.count / clamp.total : 1
            const line = description.getBoundingClientRect()
            let lastInk = Math.min(line.right, rect.x + rect.width)
            while (
              lastInk > line.left &&
              !matchingInk({
                left: lastInk - 1,
                right: lastInk,
                top: line.top,
                bottom: line.bottom,
              }).reference
            )
              lastInk--
            if (lastInk > line.left)
              ellipsisMatch = matchingInk({
                left: lastInk - 9,
                right: lastInk,
                top: line.top,
                bottom: line.bottom,
              }).match
            const property = root.querySelector(
              '[data-property-key="description"] .metadata-property-value'
            )
            if (property) {
              const value = scan(property.getBoundingClientRect(), differs)
              if (value.total) clampMismatch = Math.max(clampMismatch, value.count / value.total)
            }
            const range = doc.createRange()
            range.selectNodeContents(pill)
            const glyphs = range.getBoundingClientRect()
            missingInk = scan({ ...glyphs.toJSON(), left: glyphs.right - 7 }, differs).count
            for (const element of [
              metadata,
              ...metadata.querySelectorAll('.metadata-property'),
              pill,
            ]) {
              if (getComputedStyle(element).borderTopWidth !== '0px') continue
              const box = element.getBoundingClientRect()
              const edge = scan({ ...box.toJSON(), bottom: box.top + 2 }, differs)
              if (edge.total) edgeMismatch = Math.max(edgeMismatch, edge.count / edge.total)
            }
          }
        }
        return {
          legacyError,
          layout,
          galleryOffset,
          visibleTextLines,
          missingTextLines,
          header,
          ellipsisMatch,
          color: colored.count,
          overlayColor: overlay
            ? scan(overlay.getBoundingClientRect(), (i) =>
                [225, 15, 180].every((channel, c) => Math.abs(actual[i + c] - channel) <= 5)
              ).count
            : 0,
          missingInk,
          edgeMismatch,
          clampMismatch,
          scroll: scroller.scrollTop,
        }
      }

      if (options.deferred) {
        const previous = createTab(app.workspace, 'tab')
        await app.workspace.revealLeaf(previous)
        // Model the host's restored-leaf boundary while keeping this fixture in one window.
        const view = tab.view
        const savedState = tab.getViewState()
        const originalState = tab.getViewState
        const originalLoad = tab.loadIfDeferred
        const originalFile = Object.getOwnPropertyDescriptor(view, 'file')
        Object.defineProperty(view, 'file', { configurable: true, value: undefined })
        Object.defineProperty(tab, 'isDeferred', { configurable: true, value: true })
        tab.getViewState = () => savedState
        let loads = 0
        const restoreFile = () => {
          if (originalFile) Object.defineProperty(view, 'file', originalFile)
          else Reflect.deleteProperty(view, 'file')
        }
        tab.loadIfDeferred = async () => {
          loads++
          restoreFile()
        }
        try {
          const top = await sample('deferred', cover, options.cover, false)
          let copies = 0
          app.workspace.iterateAllLeaves((leaf: any) => {
            if (leaf.getViewState().state?.file === file.path) copies++
          })
          if (!loads || copies !== 1) throw new Error('Screenshot did not reuse the deferred leaf')
          return { top, scrolled: top }
        } finally {
          restoreFile()
          Reflect.deleteProperty(tab, 'isDeferred')
          tab.getViewState = originalState
          tab.loadIfDeferred = originalLoad
          previous.detach()
        }
      }
      let coveringTab: any
      if (options.late) {
        coveringTab = createTab(app.workspace, 'tab')
        await app.workspace.revealLeaf(coveringTab)
        const ready = cover.cloneNode(true) as HTMLImageElement
        const mount = doc.createComment('Delayed cover')
        cover.replaceWith(mount)
        win.setTimeout(() => mount.replaceWith(ready), 400)
        try {
          const top = await sample('late', ready, options.cover, false)
          return { top, scrolled: top }
        } finally {
          coveringTab.detach()
        }
      }
      const top = await sample('top', cover, options.cover, true)
      scroller.scrollTop = scroller.scrollHeight
      const gallery = await need(
        () => root.querySelector<HTMLElement>('.abele-gallery') ?? undefined
      )
      gallery.scrollIntoView({ block: 'center' })
      const galleryImage = await loaded('.abele-gallery img')
      // Keep several inventory lines above the gallery available for the pixel comparison.
      scroller.scrollTop -= 140
      const scrolled = await sample('scrolled', galleryImage, options.gallery, true)
      return { top, scrolled }
    } catch (error) {
      return { error: String(error) }
    } finally {
      overlay?.remove()
      tab?.detach()
      if (previousLeaf) app.workspace.setActiveLeaf(previousLeaf, { focus: false })
      for (const attachment of attachments) await app.vault.delete(attachment, true)
      await app.vault.delete(file, true)
      cfg.propertyWidgets = widgets
      cfg.groupProperties = groups
      app.vault.setConfig('propertiesInDocument', properties)
      await cfg.saveSettings()
    }
  }
  return run
}

const SCRIPT =
  'const createTab = ' +
  createFixtureTab.toString() +
  '\nconst run = (' +
  browserScript.toString() +
  ')()'

declare const createTab: (workspace: any, mode: 'window' | 'tab') => any

describe.skipIf(onPhone() || !isObsidianRunning() || !hasTestApi())(
  'visible note screenshot',
  () => {
    it('uses native pixels at the top and after scrolling', () => verify(false), 180_000)

    it(
      'waits for a cover mounted after showing a hidden note before native capture',
      () => verify(false, false, true),
      180_000
    )

    it(
      'loads the existing deferred note before native capture without opening a duplicate',
      () => verify(false, false, false, true),
      180_000
    )

    it('captures native pixels from the popout renderer', () => verify(false, true), 180_000)

    it('preserves visible content with the phone-sized clone fallback', async () => {
      try {
        await enterPhone(390, 844)
        await verify(true)
      } finally {
        await reloadApp('app.emulateMobile(false)')
      }
    }, 240_000)
  }
)
