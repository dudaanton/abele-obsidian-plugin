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

function darkSurface(color: string, doc: Document): boolean {
  const rgb = /^rgba?\(([\d.,\s]+)\)$/
    .exec(color)?.[1]
    .match(/[\d.]+/g)
    ?.map(Number)
  if (rgb) {
    const [red, green, blue, alpha = 1] = rgb
    return alpha > 0.5 && red * 0.2126 + green * 0.7152 + blue * 0.0722 < 160
  }
  if (!color || color === 'transparent') return false
  // Let the browser convert wide-gamut and perceptual CSS colors to sRGB.
  const canvas = doc.win.createEl('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d')
  if (!context) return false
  context.fillStyle = 'transparent'
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  const [red, green, blue, alpha] = Array.from(context.getImageData(0, 0, 1, 1).data)
  canvas.width = canvas.height = 0
  return alpha > 127 && red * 0.2126 + green * 0.7152 + blue * 0.0722 < 160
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
          return darkSurface(win.getComputedStyle(swatch).backgroundColor, scope.ownerDocument)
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
