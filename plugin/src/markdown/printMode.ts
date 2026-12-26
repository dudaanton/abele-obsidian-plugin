import type { InjectionKey } from 'vue'

export const PRINT_MODE: InjectionKey<boolean> = Symbol('abele-print')
export const PRINT_TASKS: InjectionKey<(task: Promise<unknown>) => void> =
  Symbol('abele-print-tasks')

const trustedPrintRoots = new WeakSet<Element>()
const checkedPrintPalettes = new WeakSet<Element>()

/** Propagate an already established export context into a detached render container. */
export function markPrintRoot(el: Element): void {
  trustedPrintRoots.add(el)
}

/** The host's PDF renderer runs post processors in a hidden `.print` window. */
export function isPrintMode(el: Element): boolean {
  return printRoot(el) !== undefined
}

export function printStyleScope(el: Element): Element | undefined {
  const root = printRoot(el)
  if (!root) return undefined
  const scope =
    root.closest('body > .print') ?? el.ownerDocument.querySelector('body > .print') ?? root
  if (scope.isConnected && !checkedPrintPalettes.has(scope)) {
    const win = scope.ownerDocument.defaultView
    if (win) {
      const swatch = scope.appendChild(
        scope.ownerDocument.win.createSpan({
          cls: 'abele-print-palette-swatch',
        })
      )
      try {
        const hasDarkSurface = [
          'primary',
          'primary-alt',
          'secondary',
          'secondary-alt',
          'code',
          'table',
          'table-header',
        ].some((surface) => {
          swatch.dataset.surface = surface
          const channels = win
            .getComputedStyle(swatch)
            .backgroundColor.match(/[\d.]+/g)
            ?.map(Number)
          return (
            channels &&
            (channels[3] ?? 1) > 0.5 &&
            channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722 < 160
          )
        })
        if (hasDarkSurface) scope.classList.add('abele-print-light-palette')
        checkedPrintPalettes.add(scope)
      } finally {
        swatch.remove()
      }
    }
  }
  return scope
}

function printRoot(el: Element): Element | undefined {
  for (let root: Element | null = el; root; root = root.parentElement) {
    if (trustedPrintRoots.has(root)) return root
    if (
      root.classList.contains('print') &&
      root.parentElement === root.ownerDocument.body &&
      root.closest('.workspace, .app-container') === null
    )
      return root
  }
  return undefined
}
