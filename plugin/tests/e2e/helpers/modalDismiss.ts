/** Serialized into probes. A sheet may also have a copy button and a confirmation action. */
export function modalDismiss(root: ParentNode | null | undefined, all: true): HTMLElement[]
export function modalDismiss(root: ParentNode | null | undefined): HTMLElement | undefined
export function modalDismiss(root: ParentNode | null | undefined, all = false) {
  const buttons = Array.from(
    root?.querySelectorAll<HTMLElement>('.modal-close-button, .modal-header-button') ?? []
  ).filter((button) => {
    if (button.matches('.mod-cta, .mod-done, :disabled, [aria-disabled="true"]')) return false
    if (button.matches('.mod-start, :has(svg)') && !button.querySelector('svg.lucide-x'))
      return false
    const style = button.ownerDocument.defaultView?.getComputedStyle(button)
    return (
      !button.hidden &&
      style?.display !== 'none' &&
      style?.visibility !== 'hidden' &&
      button.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) !== false
    )
  })
  return all ? buttons : buttons.at(-1)
}
