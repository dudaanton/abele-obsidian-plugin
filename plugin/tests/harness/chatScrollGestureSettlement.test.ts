import { afterEach, expect, it, vi } from 'vitest'
import { script } from '../e2e/helpers/chatScrollMatrix'

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

it.each([1, 2, 3])(
  'measures %s wheel steps after the delayed final compositor frame',
  async (steps) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const source = script('long', 'idle', false)
    const gesture = source.slice(
      source.indexOf('  const gesture ='),
      source.indexOf('  const hold =')
    )
    const el = document.createElement('div')
    document.body.append(el)
    Object.defineProperties(el, {
      scrollHeight: { value: 5000 },
      clientHeight: { value: 500 },
    })
    el.scrollTop = 1000
    const row = { move: 'one screen up', lost: 0, moved: 0, requested: 0 }
    const run = new Function(
      'el',
      'row',
      `return (async () => {
    const box = () => el, item = () => null, session = { messages: { value: [] } }
    const anchor = { isConnected: true, dataset: {} }
    const visibleAnchor = () => anchor, offset = () => 1000 - el.scrollTop
    const inputGesture = async run => run(), wait = ms => new Promise(r => setTimeout(r, ms))
    const until = async fn => { for (let n = 0; n < 100; n++) { if (fn()) return; await wait(10) } throw Error("missing receipt") }
    const frameReads = [], trace = [], phone = false, size = 'long'
    const traceDesktopWheel = () => !phone && size === 'long' && row.move === 'expanded tail'
    let worstWheel, recordTouchEnd
    let commands = 0, gestureIndex = 0, receivedInputs = 0, deliveredDelta = 0, touchY = null,
      pendingDirection, direction, gestureAnchor, measureInputStart, measureWheelReceipt,
      measureFollowingOrigin, boundaryGeometry, gestureActive = false, touchDown = false
    const cdp = async (_method, params) => {
      const sent = ++commands
      const receive = () => {
        receivedInputs++
        deliveredDelta += params.deltaY
        el.dispatchEvent(new WheelEvent("wheel", { deltaY: params.deltaY }))
      }
      const move = () => {
        el.scrollTop += params.deltaY
        el.dispatchEvent(new Event('scroll'))
        el.dispatchEvent(new Event('scrollend'))
      }
      if (sent === ${steps}) {
        // A virtual-page coordinate update can finish before the final wheel reaches the DOM.
        setTimeout(() => { el.scrollTop += 0.5; el.dispatchEvent(new Event("scroll")); el.dispatchEvent(new Event("scrollend")) }, 40)
        setTimeout(() => { receive(); el.dispatchEvent(new Event('scrollend')) }, 300)
        setTimeout(() => { el.scrollTop -= 0.5; move() }, 390)
      }
      else { receive(); move() }
      // An already queued scrollend from an earlier step is not the final step.
      if (sent > 1) el.dispatchEvent(new Event('scrollend'))
    }
    ${gesture}
    await gesture(-120, ${steps})
  })()`
    )
    const pending = run(el, row)
    await vi.runAllTimersAsync()
    await pending
    expect(row.lost).toBeLessThanOrEqual(2)
    expect(row.moved).toBe(120)
  }
)
