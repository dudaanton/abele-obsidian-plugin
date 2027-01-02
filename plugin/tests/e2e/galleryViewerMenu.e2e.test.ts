/**
 * Menus opened inside the picture viewer — the full-screen view a gallery picture opens in —
 * must show above it. The viewer covers the whole window, so a menu drawn under it is simply not
 * there for the person: they tap "More", and nothing seems to happen. Nothing in the viewer
 * answers a right click or a long press with a menu, so "More" is the one road there is.
 *
 * It is asked: at the centre of the menu, which element is on top? A menu under the viewer
 * answers with the viewer's backdrop or its picture.
 *
 * The note and picture live in `Gallery viewer e2e/` for the length of this file and are deleted
 * after it, so the fixture vault ends with nothing but `ScaleTest/` in it.
 */
import { createServer } from 'node:http'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  enterPhone,
  evalJson,
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  useDomMenus,
} from './helpers/obsidianCli'
import { evalAsync } from './helpers/githubLive'
import { modalMotion } from './helpers/modalMotion'
import { shotDir } from './helpers/shots'

const available = isObsidianRunning() && hasTestApi()
const DIR = 'Gallery viewer e2e'
const NOTE = `${DIR}/sample-gallery.md`
const PICTURE_NAME = 'sample-picture-with-a-long-file-name-'.repeat(6) + '.png'
const PICTURE = `${DIR}/${PICTURE_NAME}`
const SHORT_NAME = 'sample.png'
const SHORT_PICTURE = `${DIR}/${SHORT_NAME}`
const PHONE = { width: 390, height: 844 }

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const PRELUDE = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, ms = 15000) => {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) {
      try { const v = fn(); if (v) return v } catch {}
      await wait(100)
    }
    return null
  }
  const closeMenus = () => document.querySelectorAll('.menu').forEach((m) => m.remove())
  const closeViewer = async () => {
    const v = document.querySelector('.abele-gallery-viewer')
    if (!v) return
    v.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await until(() => !document.querySelector('.abele-gallery-viewer'), 3000)
  }
  /** The menu that is open, and what is on top at its centre. */
  const menuOnTop = () => {
    const menu = document.querySelector('.menu')
    if (!menu) return { menu: false }
    const r = menu.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 20))
    return {
      menu: true,
      onTop: !!hit && menu.contains(hit),
      hit: hit ? (hit.className || hit.tagName).toString() : null,
    }
  }
  /** Opens the note and the viewer on its first picture. */
  const openViewer = async (path = ${JSON.stringify(NOTE)}, mode = 'preview') => {
    closeMenus()
    await closeViewer()
    const file = app.vault.getAbstractFileByPath(path)
    const leaf = app.workspace.getLeaf(false)
    await leaf.setViewState({ type: 'markdown', state: { file: file.path, mode, source: false }, active: true })
    app.workspace.revealLeaf(leaf)
    // The pictures load lazily: one off screen never would, so it is scrolled to first. Looked
    // for in the active mode only: the tab may keep the other gallery hidden.
    const root = mode === "preview" ? ".markdown-preview-view" : ".cm-content"
    const img = await until(() =>
      leaf.view.containerEl.querySelector(root + " .abele-gallery img.abele-gallery__image"))
    if (!img) return { error: 'no gallery picture' }
    img.scrollIntoView({ block: 'center' })
    if (!(await until(() => img.complete && img.naturalWidth > 0))) return { error: 'the gallery picture did not load' }
    img.click()
    const viewer = await until(() => document.querySelector('.abele-gallery-viewer img.abele-gallery-viewer__image'))
    if (!viewer) return { error: 'the viewer did not open' }
    await until(() => viewer.complete && viewer.naturalWidth > 0, 5000)
    return { viewer, leaf }
  }
`

type Hit = { error?: string; menu: boolean; onTop?: boolean; hit?: string | null }

/** Opens the viewer and its "More" menu from the toolbar. */
const moreMenu = (): Hit =>
  evalAsync<Hit>(
    `(async () => {
    ${PRELUDE}
    const opened = await openViewer()
    if (opened.error) return { error: opened.error, menu: false }
    const more = Array.from(document.querySelectorAll('.abele-gallery-viewer__toolbar .abele-obsidian-icon'))
      .find((el) => el.getAttribute('aria-label')?.startsWith('More'))
    if (!more) return { error: 'no More button', menu: false }
    more.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }))
    await until(() => document.querySelector('.menu'), 3000)
    await wait(300)
    const seen = menuOnTop()
    closeMenus()
    await closeViewer()
    return seen
  })()`,
    60_000
  )

const expectOnTop = (r: Hit) => {
  expect(r.error).toBeUndefined()
  expect(r.menu).toBe(true)
  expect(r.hit === null ? 'nothing' : r.onTop ? 'the menu' : r.hit).toBe('the menu')
}

const expectTitleFits = (layout: 'desktop' | 'phone') => {
  const screenshot = shotDir('gallery-viewer-title') + '/' + layout + '.png'
  const result = evalAsync<{
    error?: string
    tooltip?: string
    clipped?: boolean
    clear?: boolean
    leftSpace?: number
    contentInset?: number
    rightGap?: number
    shortMatchesDefault?: boolean
  }>(
    `(async () => {
      ${PRELUDE}
      const opened = await openViewer()
      if (opened.error) return opened
      const modal = opened.viewer.closest('.modal')
      const title = modal.querySelector('.modal-title')
      ${modalMotion}
      await modalReady(modal)
      const bounds = title.getBoundingClientRect()
      const header = title.closest('.modal-header')
      const dialogBounds = modal.getBoundingClientRect()
      const headerBounds = header.getBoundingClientRect()
      const contentInset = headerBounds.left - dialogBounds.left + parseFloat(getComputedStyle(header).paddingLeft)
      const controls = [...modal.querySelectorAll('.modal-close-button, .modal-header-button')]
        .map(button => button.getBoundingClientRect()).filter(rect => rect.width && rect.height)
      const style = getComputedStyle(title)
      const rightControls = [...modal.querySelectorAll('.modal-close-button:not(.mod-start), .modal-header-button:not(.mod-start)')]
        .map(button => button.getBoundingClientRect()).filter(rect => rect.width && rect.height)
      const result = {
        tooltip: title.title,
        clipped: title.scrollWidth > title.clientWidth && style.textOverflow === 'ellipsis' &&
          style.overflowX === 'hidden' && style.whiteSpace === 'nowrap',
        clear: controls.length > 0 && controls.every(rect =>
          rect.left >= bounds.right || rect.right <= bounds.left),
        leftSpace: bounds.left - dialogBounds.left,
        contentInset,
        rightGap: Math.min(...rightControls.map(rect => rect.left)) - bounds.right,
      }
      const y = Math.max(0, Math.floor(dialogBounds.top))
      const bottom = Math.min(innerHeight, Math.ceil(Math.max(bounds.bottom, ...controls.map(rect => rect.bottom))))
      const shot = await require('@electron/remote').getCurrentWebContents()
        .capturePage({ x: 0, y, width: innerWidth, height: bottom - y })
      if (shot.isEmpty()) throw Error('The picture viewer header was not captured')
      require('fs').writeFileSync(${JSON.stringify(screenshot)}, shot.toPNG())

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      if (!await until(() => title.textContent === ${JSON.stringify(SHORT_NAME)}))
        throw Error('The short picture title did not open')
      await modalReady(modal)
      const titleGeometry = () => {
        const range = document.createRange()
        range.selectNodeContents(title)
        const box = title.getBoundingClientRect()
        const text = range.getBoundingClientRect()
        return [box.left, box.right, text.left, text.right]
      }
      const short = titleGeometry()
      title.classList.remove('abele-modal_title-clipped')
      const ordinary = titleGeometry()
      return { ...result, shortMatchesDefault: short.every((value, i) => Math.abs(value - ordinary[i]) < 1) }
    })()`
  )
  expect(result).toMatchObject({
    tooltip: PICTURE_NAME,
    clipped: true,
    clear: true,
    shortMatchesDefault: true,
  })
  expect(result.leftSpace).toBeGreaterThanOrEqual(result.contentInset! - 1)
  expect(result.leftSpace).toBeLessThanOrEqual(result.contentInset! + 4)
  expect(result.rightGap).toBeGreaterThanOrEqual(0)
  expect(result.rightGap).toBeLessThanOrEqual(24)
}

const windowSize = (): [number, number] =>
  evalJson<[number, number]>(`require('@electron/remote').getCurrentWindow().getContentSize()`)

const setWindowSize = async (width: number, height: number): Promise<void> => {
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWindow().setContentSize(${width}, ${height}); return 'ok' })()`,
    30_000
  )
  await pause(1500)
}

async function expectRemoteCopy() {
  await withRemotePicture(async (url) => {
    // evalLong starts a renderer job and yields between polls, so this server can answer it.
    const raw = await evalLong(
      `(async () => {
        ${PRELUDE}
        const path = ${JSON.stringify(DIR + '/remote-sample.md')}
        const { clipboard } = require('electron')
        const previousImage = clipboard.readImage()
        const previousText = clipboard.readText()
        const note = await app.vault.create(path, '::abele-gallery::\\n![](' + ${JSON.stringify(url)} + ')')
        try {
          const opened = await openViewer(path)
          if (opened.error) return opened
          const fetchError = await window.fetch(${JSON.stringify(url)}, {
            mode: "cors", cache: "no-store", signal: AbortSignal.timeout(5000),
          }).then(() => null, error => error)
          if (fetchError?.name !== "TypeError") {
            return { error: fetchError
              ? "Page fetch failed without a CORS-style rejection: " + String(fetchError)
              : "Page fetch unexpectedly accepted the no-CORS response" }
          }
          clipboard.writeText('sample clipboard sentinel')
          const host = require('@electron/remote').getCurrentWebContents()
          await host.executeJavaScript(
            ${JSON.stringify(`document.querySelector('.abele-gallery-viewer [aria-label="Copy the picture"]').click()`)},
            true
          )
          const image = await until(() => {
            const result = clipboard.readImage()
            return result.isEmpty() ? null : result
          }, 6000)
          if (!image) return { error: 'Clipboard contained no image' }
          const size = image.getSize()
          return { ...size, png: image.toPNG().subarray(0, 8).toString('hex') === '89504e470d0a1a0a' }
        } finally {
          try {
            if (previousImage.isEmpty()) clipboard.writeText(previousText)
            else clipboard.writeImage(previousImage)
          } finally {
            try {
              await closeViewer()
            } finally {
              await app.vault.delete(note, true)
            }
          }
        }
      })()`,
      60_000
    )
    const result = JSON.parse(raw) as {
      width?: number
      height?: number
      png?: boolean
      error?: string
    }
    expect(result, result.error).toEqual({ width: 73, height: 41, png: true })
  })
}

async function withRemotePicture(run: (url: string) => Promise<void>) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'image/svg+xml' })
    response.end(
      '<svg xmlns="http://www.w3.org/2000/svg" width="73" height="41"><rect width="73" height="41" fill="#287e75"/></svg>'
    )
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing fixture address')
    await run(`http://127.0.0.1:${address.port}/sample.svg`)
  } finally {
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

async function expectRemoteCover(
  layout: 'desktop' | 'phone',
  mode: 'source' | 'preview' = 'source'
) {
  const screenshots = shotDir('gallery-remote-cover')
  await withRemotePicture(async (url) => {
    const raw = await evalLong(
      `(async () => {
      ${PRELUDE}
      const url = ${JSON.stringify(url)}
      const path = ${JSON.stringify(DIR + '/sample-remote-cover.md')}
      const note = await app.vault.create(path, "# Sample\\n\\n::abele-gallery::\\n![](" + url + "#image)")
      const capture = async (state) => {
        await wait(300)
        const shot = await require("@electron/remote").getCurrentWebContents().capturePage()
        if (shot.isEmpty()) throw Error("Empty gallery screenshot")
        require("fs").writeFileSync(${JSON.stringify(screenshots + '/' + layout + '-')} + state + ".png", shot.toPNG())
      }
      try {
        const mode = ${JSON.stringify(mode)}
        const opened = await openViewer(path, mode)
        if (opened.error) throw Error(opened.error)
        const more = await until(() => document.querySelector(".abele-gallery-viewer__toolbar [aria-label^=More]"))
        if (!more) throw Error("No More button for remote picture")
        const rect = more.getBoundingClientRect()
        more.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: rect.x, clientY: rect.y }))
        const cover = await until(() => Array.from(document.querySelectorAll(".menu-item"))
          .find(item => item.textContent.trim() === "Set as cover"))
        if (!cover) throw Error("No Set as cover item")
        await capture(mode === "preview" ? "reading-menu" : "menu")
        cover.click()
        const stored = await until(() => app.metadataCache.getFileCache(note)?.frontmatter?.cover)
        await closeViewer()
        const root = opened.leaf.view.containerEl
        const thumb = await until(() => root.querySelector(".metadata-property[data-property-key=cover] .abele-property-files img"))
        if (!thumb) throw Error("No cover property thumbnail")
        thumb.scrollIntoView({ block: "nearest" })
        const thumbnail = await until(() => thumb.getAttribute("src") === url && thumb.complete && thumb.naturalWidth > 0)
        if (mode === "preview") return { stored, thumbnail: !!thumbnail }
        const edit = await until(() => root.querySelector(".cm-content .abele-gallery [aria-label^=Edit]"))
        if (!edit) throw Error("No gallery edit action")
        edit.scrollIntoView({ block: "center" })
        edit.click()
        const button = await until(() => root.querySelector(".abele-gallery__edit-list [aria-label*=cover]:not([disabled])"))
        if (!button) throw Error("No enabled cover action in edit list")
        await capture("edit")
        return { stored, thumbnail: !!thumbnail }
      } finally {
        closeMenus()
        await closeViewer()
        for (const leaf of app.workspace.getLeavesOfType("markdown"))
          if (leaf.view.file?.path === path) leaf.detach()
        await app.vault.delete(note, true)
      }
    })()`,
      90_000
    )
    expect(JSON.parse(raw)).toEqual({ stored: url, thumbnail: true })
  })
}

describe.skipIf(!available)('menus in the picture viewer', () => {
  beforeAll(() => {
    useDomMenus()
    evalAsync(`(async () => {
      const old = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
      if (old) await app.vault.delete(old, true)
      await app.vault.createFolder(${JSON.stringify(DIR)})
      const c = document.createElement('canvas'); c.width = 320; c.height = 200
      const x = c.getContext('2d'); x.fillStyle = '#2a7ab0'; x.fillRect(0, 0, 320, 200)
      const bytes = Uint8Array.from(atob(c.toDataURL('image/png').split(',')[1]), (ch) => ch.charCodeAt(0))
      await app.vault.createBinary(${JSON.stringify(PICTURE)}, bytes.buffer)
      await app.vault.createBinary(${JSON.stringify(SHORT_PICTURE)}, bytes.buffer)
      await app.vault.create(${JSON.stringify(NOTE)},
        '# Sample\\n\\n::abele-gallery::\\n![[${PICTURE}]]\\n![[${SHORT_PICTURE}]]\\n\\nAfter.\\n')
      return { ok: true }
    })()`)
  })

  afterAll(() => {
    evalAsync(`(async () => {
      document.querySelectorAll('.menu').forEach((m) => m.remove())
      document.querySelector('.abele-gallery-viewer')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      for (const l of app.workspace.getLeavesOfType('markdown'))
        if (l.view.file?.path.startsWith(${JSON.stringify(DIR + '/')})) l.detach()
      const f = app.vault.getAbstractFileByPath(${JSON.stringify(DIR)})
      if (f) await app.vault.delete(f, true)
      return { ok: true }
    })()`)
  })

  it('keeps the viewer under the layers Obsidian opens over a dialog: menus and notices', () => {
    // The stacking alone, with Obsidian's own styles for a menu and a notice, and the plugin's
    // for the viewer: no drawing needed, so it holds even where the note never renders.
    const r = evalJson<Record<string, string>>(`(() => {
      const viewer = document.body.createDiv({ cls: 'abele-gallery-viewer' })
      const at = (el) => {
        const b = el.getBoundingClientRect()
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(b.height / 2, 10))
        return hit && el.contains(hit) ? 'on top' : (hit ? String(hit.className) : 'nothing')
      }
      const menu = document.body.createDiv({ cls: 'menu' })
      menu.createDiv({ cls: 'menu-item', text: 'Sample item' })
      Object.assign(menu.style, { left: '100px', top: '100px' })
      const notices = document.body.createDiv({ cls: 'notice-container' })
      const notice = notices.createDiv({ cls: 'notice', text: 'Sample notice' })
      const out = { menu: at(menu), notice: at(notice) }
      menu.remove(); notices.remove(); viewer.remove()
      return out
    })()`)
    expect(r).toEqual({ menu: 'on top', notice: 'on top' })
  })

  it('shows the "More" menu above the viewer', () => {
    expectOnTop(moreMenu())
  })

  it('copies a remote picture without CORS', expectRemoteCopy, 90_000)

  it('sets and displays a remote cover', () => expectRemoteCover('desktop'), 120_000)

  it(
    'sets and displays a remote cover in reading view',
    () => expectRemoteCover('desktop', 'preview'),
    120_000
  )

  it('clips a long picture title before the close button', async () => {
    const size = windowSize()
    try {
      await setWindowSize(800, 700)
      expectTitleFits('desktop')
    } finally {
      await setWindowSize(...size)
    }
  })

  describe('on a phone', () => {
    let size: [number, number] = [0, 0]

    beforeAll(async () => {
      size = windowSize()
      await enterPhone(PHONE.width, PHONE.height)
      // A hidden window hands back no frame after a reload until its size is nudged.
      await setWindowSize(PHONE.width + 2, PHONE.height + 2)
      await setWindowSize(PHONE.width, PHONE.height)
    }, 300_000)

    afterAll(async () => {
      if (size[0]) await setWindowSize(size[0], size[1])
      await reloadApp('app.emulateMobile(false)')
    }, 180_000)

    it('shows the "More" menu above the viewer', () => {
      expectOnTop(moreMenu())
    })

    it('copies a remote picture without CORS', expectRemoteCopy, 90_000)

    it('sets and displays a remote cover', () => expectRemoteCover('phone'), 120_000)

    it(
      'sets and displays a remote cover in reading view',
      () => expectRemoteCover('phone', 'preview'),
      120_000
    )

    it('clips a long picture title before the close button', () => expectTitleFits('phone'))
  })
})
