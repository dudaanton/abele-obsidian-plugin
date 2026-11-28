/** Choose a vertical swipe that starts and ends in the page area above the keyboard. */
export function phoneVisibleSwipe(
  innerHeight: number,
  viewport: { offsetTop: number; height: number } | null | undefined,
  keyboardHeight: number
): { startY: number; endY: number } {
  const top = viewport?.offsetTop ?? 0
  const bottom = Math.min(
    innerHeight - keyboardHeight,
    viewport ? viewport.offsetTop + viewport.height : innerHeight
  )
  if (bottom - top < 200)
    throw new Error(`No room for a phone swipe above the keyboard: ${bottom - top}`)
  return { startY: Math.round(top + (bottom - top) / 2), endY: Math.round(top + 80) }
}
