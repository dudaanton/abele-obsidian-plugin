/** Serialized into probes. A sheet may also have a copy button and a confirmation action. */
export function modalDismiss(root: ParentNode | null | undefined, all: true): HTMLElement[]
export function modalDismiss(root: ParentNode | null | undefined): HTMLElement | undefined
export function modalDismiss(root: ParentNode | null | undefined, all = false) {
  const visible = (button: HTMLElement) => {
    if (button.matches('.mod-warning, :disabled, [aria-disabled="true"]')) return false
    if (button.matches('.mod-cta, .mod-done') && !button.hasAttribute('data-abele-dismiss'))
      return false
    const style = button.ownerDocument.defaultView?.getComputedStyle(button)
    return (
      !button.hidden &&
      style?.display !== 'none' &&
      style?.visibility !== 'hidden' &&
      button.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) !== false
    )
  }
  const footerModal = '.abele-modal_footer-dismiss'
  const candidates = Array.from(
    root?.querySelectorAll<HTMLElement>(
      '.modal-close-button, .modal-header-button, .abele-modal_footer-dismiss'
    ) ?? []
  )
  if ((root as HTMLElement)?.matches?.(footerModal)) candidates.unshift(root as HTMLElement)
  const buttons: HTMLElement[] = []
  for (const candidate of candidates) {
    // The host keeps an outgoing sheet mounted beyond the lifetime of its contents.
    if (candidate.closest('.modal-container.is-closing, .modal.is-closing')) continue
    if (candidate.matches(footerModal)) {
      // Localized dialogs identify the exit explicitly. Other neutral buttons can clear data.
      const exits = Array.from(
        candidate.querySelectorAll<HTMLElement>('.abele-modal__footer button')
      ).filter(
        (button) =>
          (button.hasAttribute('data-abele-dismiss') ||
            /^(Cancel|Close)$/.test(button.textContent?.trim() ?? '')) &&
          visible(button)
      )
      if (exits.length !== 1) throw Error('Expected one visible footer dismiss control')
      buttons.push(exits[0])
    } else if (
      !candidate.closest(footerModal) &&
      visible(candidate) &&
      (!candidate.matches('.mod-start, :has(svg)') || candidate.querySelector('svg.lucide-x'))
    ) {
      buttons.push(candidate)
    }
  }
  return all ? buttons : buttons.at(-1)
}
