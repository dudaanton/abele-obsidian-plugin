import type { VisibleRect } from './ScreenshotTool'

/** CSS ellipses are paint, so neither the text node nor the serialized SVG contains them. */
export function clampedLines(source: HTMLElement, css: CSSStyleDeclaration): string | undefined {
  const count = Number.parseInt(css.getPropertyValue('-webkit-line-clamp'), 10)
  if (!(count > 0) || source.querySelector('img, svg, input, textarea, button, a')) return
  const doc = source.ownerDocument
  const bounds = source.getBoundingClientRect()
  if (!bounds.width || !bounds.height) return
  const walker = doc.createTreeWalker(source, 4)
  const range = doc.createRange()
  const rows: Array<{ top: number; letters: Array<{ text: string; right: number }> }> = []
  const ellipsis = doc.win.createEl('canvas').getContext('2d')
  if (!ellipsis) return
  ellipsis.font = css.font || `${css.fontSize} ${css.fontFamily}`
  const edge =
    bounds.right -
    (parseFloat(css.paddingRight) || 0) -
    (parseFloat(css.borderRightWidth) || 0) -
    ellipsis.measureText('…').width
  let truncated = false
  let offset = 0
  for (let node = walker.nextNode(); node && !truncated; node = walker.nextNode()) {
    const value = node.textContent ?? ''
    let start = 0
    for (const { segment } of new Intl.Segmenter().segment(value)) {
      if (++offset > 2048) return
      range.setStart(node, start)
      start += segment.length
      range.setEnd(node, start)
      const box = range.getBoundingClientRect()
      if (!box.width) continue
      let row = rows.at(-1)
      if (!row || Math.abs(box.top - row.top) > 2) {
        if (rows.length === count || box.top >= bounds.bottom) {
          truncated = true
          break
        }
        row = { top: box.top, letters: [] }
        rows.push(row)
      }
      row.letters.push({ text: segment, right: box.right })
    }
  }
  if (!truncated && source.scrollHeight <= source.clientHeight + 1) return
  const last = rows.at(-1)
  if (!last) return
  while ((last.letters.at(-1)?.right ?? -Infinity) > edge) last.letters.pop()
  return (
    rows
      .map(({ letters }) =>
        letters
          .map(({ text }) => text)
          .join('')
          .trimEnd()
      )
      .join('\n') + '…'
  )
}

export function freezeBlockChildren(
  source: HTMLElement,
  target: HTMLElement,
  win: Window,
  bounds: Pick<VisibleRect, 'width' | 'height'> & { left: number; top: number },
  clones: Map<Element, HTMLElement>,
  styles: (node: HTMLElement) => Map<string, string>
) {
  const children = Array.from(source.children).filter((child) => clones.has(child))
  if (!children.length) return
  const css = win.getComputedStyle(source)
  const scrolls = source.scrollLeft !== 0 || source.scrollTop !== 0
  const blockFlow =
    ['block', 'flow-root'].includes(css.display) &&
    !Array.from(source.childNodes).some(
      (node) => node.nodeType === 3 && node.textContent?.trim()
    ) &&
    children.every((child) => {
      const style = win.getComputedStyle(child)
      return (
        ['block', 'flow-root', 'flex', 'grid', '-webkit-box', 'none'].includes(style.display) &&
        ['static', 'relative', 'sticky', 'absolute', 'fixed'].includes(style.position)
      )
    })
  if (!scrolls && !blockFlow) return
  if (css.position === 'static') styles(target).set('position', 'relative')
  styles(target).set('box-sizing', 'border-box')
  styles(target).set('height', `${bounds.height}px`)
  for (const child of children) {
    const box = child.getBoundingClientRect()
    if (!box.width || !box.height) continue
    const node = clones.get(child)
    if (!node) continue
    const layout = styles(node)
    const position = win.getComputedStyle(child).position
    if (position === 'sticky' || position === 'fixed' || child.matches('.view-header')) {
      // Keep painted chrome above the content, including when a sticky header has no z-index.
      const z = win.getComputedStyle(child).zIndex
      layout.set('z-index', z === 'auto' ? '1' : z)
    }
    for (const [name, value] of Object.entries({
      position: 'absolute',
      inset: 'auto',
      'inset-block': 'auto',
      'inset-inline': 'auto',
      margin: '0',
      'margin-block': '0',
      'margin-inline': '0',
      top: `${box.top - bounds.top - source.clientTop}px`,
      left: `${box.left - bounds.left - source.clientLeft}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
      boxSizing: 'border-box',
      transform: 'none',
      translate: 'none',
    }))
      layout.set(
        name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()),
        value
      )
  }
}
