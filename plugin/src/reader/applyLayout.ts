interface LayoutRenderer {
  getAttribute(name: string): string | null
  setAttribute(name: string, value: string): void
  hasAttribute(name: string): boolean
  setFlow?(flow: string, anchor?: Range, keep?: boolean): void
}

/** Applies permanent reader settings to the current renderer. */
export function applyReaderLayout(
  renderer: LayoutRenderer,
  attributes: Record<string, string>
): void {
  for (const [name, value] of Object.entries(attributes))
    if (name === 'flow' && renderer.setFlow && renderer.hasAttribute('data-keep')) {
      // A permanent choice supersedes the temporary scroll used during selection,
      // even when both currently say "scrolled". Releasing the selection must not undo it.
      renderer.setFlow(value, undefined, false)
    } else if (renderer.getAttribute(name) !== value) renderer.setAttribute(name, value)
}
