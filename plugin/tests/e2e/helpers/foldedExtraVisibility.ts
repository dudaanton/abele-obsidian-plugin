/** Folded metadata wraps onto a fully clipped line when the preview has no spare width. */
export function isClippedFoldedExtra(element: Element): boolean {
  if (!element.matches('.abele-tool-preview__folder, .abele-tool-preview__detail')) return false
  const preview = element.parentElement
  if (!preview?.matches('.abele-tool-preview')) return false
  const style = getComputedStyle(preview)
  return (
    style.overflowY === 'clip' &&
    element.getBoundingClientRect().top >= preview.getBoundingClientRect().bottom
  )
}
