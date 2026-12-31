import { releasesFocus, TAP_SLOP_PX } from './fieldFocus'

// Editor widgets depend on the native press moving focus out of the note. Canvas
// owns its pointer/click sequence, including native publication-review actions.
// Cancelling touchend in either surface skips that sequence; leave it to the host.
const NATIVE_TAP =
  '[data-abele-native-tap], .cm-editor, .abele-canvas-viewer, .abele-canvas-chrome, .abele-canvas-publication-review'

/** Complete a short stationary touch even when WebKit omits the compatibility click. */
export function tapActivation<T>(
  activate: (event: MouseEvent, key: T) => void,
  enabled = () => true
) {
  let start: { id: number; x: number; y: number; at: number; target: EventTarget | null } | null =
    null
  let last = { at: -Infinity, key: undefined as T | undefined, target: null as EventTarget | null }
  const completed = new WeakSet<MouseEvent>()
  const cancel = () => {
    start = null
  }
  const touchstart = (event: TouchEvent) => {
    start = null
    // Synthetic or pointer-bridged events may have no touch lists. Leave those
    // gestures to their caller's normal click handling rather than claiming them.
    if (!enabled() || !event.touches || !event.changedTouches || event.touches.length !== 1) return
    const point = event.touches[0]
    start = {
      id: point.identifier,
      x: point.clientX,
      y: point.clientY,
      at: Date.now(),
      target: event.currentTarget,
    }
  }
  const touchmove = (event: TouchEvent) => {
    const tap = start
    if (!tap) return
    if (!event.touches || !event.changedTouches) {
      start = null
      return
    }
    const point = Array.from(event.changedTouches).find((p) => p.identifier === tap.id)
    if (
      event.touches.length > 1 ||
      (point && Math.hypot(point.clientX - tap.x, point.clientY - tap.y) > TAP_SLOP_PX)
    )
      start = null
  }
  const touchend = (event: TouchEvent, key: T) => {
    touchmove(event)
    const tap = start
    start = null
    if (
      !enabled() ||
      !tap ||
      event.touches.length ||
      tap.target !== event.currentTarget ||
      Date.now() - tap.at > 500 ||
      !event.cancelable ||
      event.defaultPrevented ||
      (event.currentTarget as Element | null)?.closest(NATIVE_TAP) ||
      !Array.from(event.changedTouches).some((p) => p.identifier === tap.id)
    )
      return
    event.preventDefault()
    last = { at: Date.now(), key, target: event.currentTarget }
    const target = event.currentTarget as HTMLElement
    const connected = target.isConnected
    const dispatch = () => {
      // Committing a field may disable the action or close its form.
      if (!enabled() || (connected && !target.isConnected)) return
      const click = new MouseEvent('click', {
        clientX: tap.x,
        clientY: tap.y,
        detail: 1,
        bubbles: true,
        cancelable: true,
      })
      completed.add(click)
      // Dispatch on the control so target/currentTarget and bubbling match ordinary activation.
      target.dispatchEvent(click)
    }
    const active = target.ownerDocument.activeElement as HTMLElement | null
    if (releasesFocus(target, active)) {
      // Cancelling touchend also cancels native focus transfer. Blur explicitly so
      // WebKit publishes the edited field's change before the action reads it.
      active?.blur()
      // Let reactive commit handlers publish updated props before rechecking the
      // action. A microtask stays within the touch gesture, without a timer or click retry.
      queueMicrotask(dispatch)
    } else dispatch()
  }
  const click = (event: MouseEvent, key: T) => {
    if (
      !completed.has(event) &&
      event.detail !== 0 &&
      key === last.key &&
      event.currentTarget === last.target &&
      Date.now() - last.at < 700
    ) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    activate(event, key)
  }
  return { touchstart, touchmove, touchend, click, cancel }
}
