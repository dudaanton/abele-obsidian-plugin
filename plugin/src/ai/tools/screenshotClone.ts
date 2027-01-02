import domtoimage from 'dom-to-image-more'
import { requestUrl } from 'obsidian'
import type { VisibleRect } from './ScreenshotTool'
import { clampedLines, freezeBlockChildren } from './screenshotLayout'
import { abortable, shownImages } from './screenshotWait'

const placeholder = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const maxPictures = 12
const maxPictureBytes = 2 * 1024 * 1024

async function pictureData(url: string): Promise<string> {
  try {
    const response = await requestUrl({ url, throw: false })
    const type = Object.entries(response.headers)
      .find(([name]) => name.toLowerCase() === 'content-type')?.[1]
      .split(';')[0]
      .trim()
    if (
      response.status !== 200 ||
      !type ||
      !/^image\/(png|jpeg|gif|webp|avif|bmp)$/i.test(type) ||
      response.arrayBuffer.byteLength > maxPictureBytes
    )
      return placeholder
    return await new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : placeholder)
      reader.onerror = () => resolve(placeholder)
      reader.readAsDataURL(new Blob([response.arrayBuffer], { type }))
    })
  } catch {
    return placeholder
  }
}

async function remotePictures(el: HTMLElement, rect: VisibleRect, signal?: AbortSignal) {
  const sources = new Set(
    shownImages(el, rect)
      .filter((img) => img.complete && img.naturalWidth > 0)
      .map((img) => img.currentSrc || img.src)
      .filter((url) => /^https?:\/\//i.test(url))
  )
  const win = el.ownerDocument.defaultView ?? window
  const data = new Map<string, string>()
  if (!sources.size) return data
  let timer: number | undefined
  try {
    await abortable(
      Promise.race([
        new Promise<void>((resolve) => {
          timer = win.setTimeout(resolve, 2000)
        }),
        Promise.all(
          Array.from(sources)
            .slice(0, maxPictures)
            .map(async (url) => {
              data.set(url, await pictureData(url))
            })
        ),
      ]),
      signal
    )
    return new Map(data)
  } finally {
    win.clearTimeout(timer)
  }
}

export async function captureScreenshotClone(
  el: HTMLElement,
  rect: VisibleRect,
  signal?: AbortSignal
) {
  signal?.throwIfAborted()
  const win = el.ownerDocument.defaultView ?? window
  const pictures = await remotePictures(el, rect, signal)
  const bounds = el.getBoundingClientRect()
  const remoteClones = new Map<HTMLElement, string>()
  const layoutStyles = new Map<HTMLElement, Map<string, string>>()
  const clones = new Map<Element, HTMLElement>()
  const ellipses = new Map<HTMLElement, string>()
  function styles(node: HTMLElement) {
    let layout = layoutStyles.get(node)
    if (!layout) {
      layout = new Map()
      layoutStyles.set(node, layout)
    }
    return layout
  }
  return abortable(
    domtoimage.toPng(el, {
      width: rect.width,
      bgcolor:
        win.getComputedStyle(el).getPropertyValue('--background-primary').trim() || undefined,
      height: rect.height,
      copyDefaultStyles: false,
      style: { boxSizing: 'border-box', margin: '0', overflow: 'hidden' },
      imagePlaceholder: placeholder,
      adjustClonedNode(original, clone, after) {
        if (!after || original.nodeType !== 1 || clone.nodeType !== 1) return
        const source = original as HTMLElement
        const target = clone as HTMLElement
        const css = win.getComputedStyle(source)
        if (!target.style) return
        // Set longhands explicitly. A copied shorthand can reinstate the default border.
        for (const edge of ['top', 'right', 'bottom', 'left']) {
          const name = `border-${edge}-width`
          target.style.setProperty(name, css.getPropertyValue(name))
        }
        target.style.textOverflow = css.textOverflow
        clones.set(source, target)
        const layout = styles(target)
        const lines = clampedLines(source, css)
        if (lines !== undefined) ellipses.set(target, lines)
        if (css.backdropFilter && css.backdropFilter !== 'none') {
          // The SVG compositor has a different backdrop from the live window.
          layout.set('backdrop-filter', 'none')
        }
        if (
          [css.overflowX, css.overflowY].some((value) => value === 'auto' || value === 'scroll')
        ) {
          // The clone mirrors scroll offsets by translating content. Its scrollbar would
          // represent an unrelated, unscrolled position.
          layout.set('scrollbar-width', 'none')
        }
        // Preserve fractional content widths and let inline text keep its natural width.
        if (css.display !== 'inline') target.style.width = css.width
        if (source.tagName === 'IMG') {
          const image = source as HTMLImageElement
          const url = image.currentSrc || image.src
          target.removeAttribute('srcset')
          target.removeAttribute('sizes')
          if (/^https?:\/\//i.test(url)) {
            const embedded = pictures.get(url) ?? placeholder
            remoteClones.set(target, embedded)
            target.setAttribute('src', embedded)
          }
        }
      },
      onclone(clone) {
        // The library resolves responsive image attributes after its per-node hook.
        for (const [image, embedded] of remoteClones) image.setAttribute('src', embedded)
        for (const [source, target] of clones) {
          if (ellipses.has(target)) continue
          freezeBlockChildren(
            source as HTMLElement,
            target,
            win,
            source.getBoundingClientRect(),
            clones,
            styles
          )
        }
        for (const [node, lines] of ellipses) {
          node.textContent = lines
          const layout = styles(node)
          layout.set('display', 'block')
          layout.set('-webkit-line-clamp', 'none')
          layout.set('white-space', 'pre')
        }
        for (const [node, layout] of layoutStyles) {
          for (const [name, value] of layout) {
            node.style.removeProperty(name)
            node.style.setProperty(name, value, 'important')
          }
        }
        clone.style.width = `${bounds.width}px`
        clone.style.height = `${bounds.height}px`
        const x = bounds.left - rect.x
        const y = bounds.top - rect.y
        if (x || y) clone.style.translate = `${x}px ${y}px`
      },
    }),
    signal
  )
}
