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
/** A copied used height prevents a last child's margin from collapsing through its parent. */
export function keepsAutoHeight(
  source: HTMLElement,
  css: CSSStyleDeclaration,
  height: string,
  clamp: string
): boolean {
  return (
    height === 'auto' &&
    css.display === 'block' &&
    css.position === 'static' &&
    css.writingMode === 'horizontal-tb' &&
    css.overflowX === 'visible' &&
    css.overflowY === 'visible' &&
    css.paddingBottom === '0px' &&
    css.borderBottomWidth === '0px' &&
    !(Number.parseInt(clamp, 10) > 0) &&
    source.scrollTop === 0 &&
    source.scrollLeft === 0 &&
    source.lastElementChild !== null &&
    !source.matches('video, audio, object, iframe, canvas, svg')
  )
}
