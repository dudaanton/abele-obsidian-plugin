/** A word's centre in host coordinates, only when both documents can receive the tap. */
export function readerTapPoint(
  doc: Document,
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
): { x: number; y: number } | null {
  const frame = doc.defaultView?.frameElement
  if (!frame) return null
  const x = rect.left + rect.width / 2,
    y = rect.top + rect.height / 2
  if (
    rect.width <= 0 ||
    rect.height <= 0 ||
    x < 0 ||
    y < 0 ||
    x >= doc.defaultView!.innerWidth ||
    y >= doc.defaultView!.innerHeight ||
    !doc.elementFromPoint(x, y)
  )
    return null
  const box = frame.getBoundingClientRect()
  const point = { x: Math.round(box.left + x), y: Math.round(box.top + y) }
  if (frame.ownerDocument.elementFromPoint(point.x, point.y) !== frame) return null
  return point
}
