import domtoimage from 'dom-to-image-more'
import { requestUrl } from 'obsidian'
import type { VisibleRect } from './ScreenshotTool'
import { clampedLines } from './screenshotLayout'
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
  const ellipses = new Map<HTMLElement, string>()
  const clones = new Map<HTMLElement, HTMLElement>()
  const scrollers: HTMLElement[] = []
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
        clones.set(source, target)
        if (source.scrollLeft || source.scrollTop) scrollers.push(source)
        // Set longhands explicitly. A copied shorthand can reinstate the default border.
        for (const edge of ['top', 'right', 'bottom', 'left']) {
          const name = `border-${edge}-width`
          target.style.setProperty(name, css.getPropertyValue(name))
        }
        target.style.textOverflow = css.textOverflow
        const layout = new Map<string, string>()
        const clamp = css.getPropertyValue('-webkit-line-clamp')
        const lines = clampedLines(source, css)
        if (lines !== undefined) {
          ellipses.set(target, lines)
          layout.set('display', 'block')
          layout.set('-webkit-line-clamp', 'none')
          layout.set('white-space', 'pre')
          layout.set('height', css.height)
          for (const edge of ['top', 'right', 'bottom', 'left']) {
            const margin = `margin-${edge}`
            layout.set(margin, css.getPropertyValue(margin))
          }
        } else if (Number.parseInt(clamp, 10) > 0) {
          // Reapply these as a set after computed-style copying. Chromium can serialize
          // aliases for display and line-clamp that reset the legacy clamping context.
          for (const name of [
            'display',
            '-webkit-box-orient',
            '-webkit-line-clamp',
            'overflow-x',
            'overflow-y',
            'text-overflow',
          ]) {
            layout.set(name, css.getPropertyValue(name))
          }
        }
        if (lines === undefined && source.tagName === 'P') {
          layout.set('margin-block-start', css.marginBlockStart)
          layout.set('margin-block-end', css.marginBlockEnd)
        }
        if (css.backdropFilter && css.backdropFilter !== 'none') {
          // The SVG compositor has a different backdrop from the live window.
          layout.set('backdrop-filter', 'none')
        }
        if (
          [css.overflowX, css.overflowY].some((value) => value === 'auto' || value === 'scroll')
        ) {
          // The clone mirrors scroll offsets by moving content. Its scrollbar would
          // represent an unrelated, unscrolled position.
          layout.set('scrollbar-width', 'none')
        }
        if (layout.size) layoutStyles.set(target, layout)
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
        for (const [node, lines] of ellipses) node.textContent = lines
        for (const [node, layout] of layoutStyles) {
          for (const [name, value] of layout) node.style.setProperty(name, value)
        }
        for (const [source, target] of clones) {
          if (source.tagName !== 'P' || !ellipses.has(target)) continue
          const parent = source.parentElement
          const next = source.nextElementSibling
          const nextClone = next && clones.get(next as HTMLElement)
          if (!parent || !next || !nextClone) continue
          if (!['block', 'flow-root'].includes(win.getComputedStyle(parent).display)) continue
          const nextStyle = win.getComputedStyle(next)
          if (
            !['block', 'flow-root', 'flex', 'grid'].includes(nextStyle.display) ||
            !['static', 'relative'].includes(nextStyle.position) ||
            nextStyle.float !== 'none'
          )
            continue
          const gap = next.getBoundingClientRect().top - source.getBoundingClientRect().bottom
          if (gap <= 0) continue
          // Carry the rendered gap across the clamp-to-block change in a single margin.
          for (const [node, margin, value] of [
            [target, 'margin-bottom', '0px'],
            [nextClone, 'margin-top', `${gap}px`],
          ] as const) {
            node.style.setProperty(margin, value, 'important')
          }
        }
        for (const source of scrollers) {
          const blockFlow = ['block', 'flow-root'].includes(win.getComputedStyle(source).display)
          let shiftedBlock = false
          for (const child of Array.from(source.children) as HTMLElement[]) {
            const target = clones.get(child)
            if (!target || child.tagName === 'STYLE') continue
            const css = win.getComputedStyle(child)
            if (css.position === 'sticky' || css.position === 'fixed') continue
            if (css.position === 'absolute' && child.offsetParent !== source) continue

            const inFlow = css.position !== 'absolute'
            if (
              blockFlow &&
              inFlow &&
              !css.display.startsWith('inline') &&
              css.display !== 'none'
            ) {
              if (!shiftedBlock && source.scrollTop) {
                target.style.setProperty(
                  'margin-top',
                  `calc(${css.marginTop} - ${source.scrollTop}px)`,
                  'important'
                )
                shiftedBlock = true
              }
              if (source.scrollLeft) {
                target.style.setProperty(
                  'margin-left',
                  `calc(${css.marginLeft} - ${source.scrollLeft}px)`,
                  'important'
                )
              }
              continue
            }

            // Relative offsets preserve flex and grid placement and do not create the
            // stacking context that made scrolled content cover the floating controls.
            if (css.position === 'static') target.setCssProps({ position: 'relative' })
            for (const [offset, start, end] of [
              [source.scrollLeft, 'left', 'right'],
              [source.scrollTop, 'top', 'bottom'],
            ] as const) {
              if (!offset) continue
              const fromEnd =
                css.position !== 'static' && css[start] === 'auto' && css[end] !== 'auto'
              const edge = fromEnd ? end : start
              let inset = css.position === 'static' ? 'auto' : css[edge]
              if (inset === 'auto' && css.position === 'absolute') {
                const origin = start === 'left' ? child.offsetLeft : child.offsetTop
                const margin = start === 'left' ? css.marginLeft : css.marginTop
                inset = `${origin - (parseFloat(margin) || 0)}px`
              }
              target.style.setProperty(
                edge,
                `calc(${inset === 'auto' ? '0px' : inset} + ${fromEnd ? offset : -offset}px)`,
                'important'
              )
            }
          }
        }
        clone.style.width = `${bounds.width}px`
        clone.style.height = `${bounds.height}px`
        clone.style.translate = `${bounds.left - rect.x}px ${bounds.top - rect.y}px`
      },
    }),
    signal
  )
}
