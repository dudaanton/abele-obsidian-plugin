import { afterEach, expect, it, vi } from 'vitest'
import { script } from '../e2e/helpers/chatScrollMatrix'

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

it.each([
  { steps: 1, touch: false, boundary: false },
  { steps: 2, touch: false, boundary: false },
  { steps: 3, touch: false, boundary: false },
  { steps: 3, touch: true, boundary: true, idle: false },
  { steps: 3, touch: true, boundary: true, idle: true },
  { steps: 3, touch: true, boundary: true, top: true },
  { steps: 3, touch: true, boundary: false },
])(
  'settles $steps steps (touch=$touch, live boundary=$boundary)',
  async ({ steps, touch, boundary, idle, top }) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const source = script('long', touch ? 'text' : 'idle', touch)
    const gesture = source.slice(
      source.indexOf('  const gesture ='),
      source.indexOf('  const hold =')
    )
    const el = document.createElement('div')
    document.body.append(el)
    Object.defineProperties(el, {
      clientHeight: { value: 500 },
    })
    el.scrollTop = touch ? 3993 : 1000
    const row = { move: 'one screen up', lost: 0, moved: 0, requested: 0 }
    let height = 5000
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => height })
    const grow = () => {
      height += 3
      el.scrollTop += 3
    }
    const run = new Function(
      'grow',
      'el',
      'row',
      `return (async () => {
    const box = () => el, item = id => id === ${JSON.stringify(top ? 'm0' : 'tail')} ? el : null, session = { isStreaming: { value: ${touch && !idle} }, messages: { value: [{ id: 'tail' }] } }
    const anchor = { isConnected: true, dataset: {} }
    const visibleAnchor = () => anchor, offset = () => 1000 - el.scrollTop + (${top} ? el.scrollHeight : 0)
    const inputGesture = async run => run(), wait = ms => new Promise(r => setTimeout(r, ms))
    const until = async fn => { for (let n = 0; n < 100; n++) { if (fn()) return; await wait(10) } throw Error("missing receipt") }
    const frameReads = [], trace = [], phone = ${touch}, state = phone ? 'text' : 'idle', size = 'long'
    const traceDesktopWheel = () => !phone && size === 'long' && row.move === 'expanded tail'
    let worstWheel, recordTouchEnd
    let commands = 0, gestureIndex = 0, receivedInputs = 0, deliveredDelta = 0, touchY = null,
      pendingDirection, direction, gestureAnchor, measureInputStart, measureWheelReceipt,
      measureFollowingOrigin, boundaryGeometry, gestureActive = false, touchDown = false
    const cdp = async (_method, params) => {
      if (phone) {
        if (params.type === 'touchEnd') {
          recordTouchEnd()
          for (let delay = 32; delay <= 800; delay += 16) setTimeout(() => {
            if (delay === 32) el.scrollTop = ${top} ? 0 : el.scrollHeight - el.clientHeight - (${boundary} ? 0 : 100)
            grow()
            if (${top}) el.scrollTop = 0
          }, delay)
        }
        return
      }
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
    await gesture(${touch ? (top ? -510 : 510) : -120}, ${steps})
  })()`
    )
    const pending = run(grow, el, row).then(
      () => undefined,
      (error: Error) => error.message
    )
    await vi.runAllTimersAsync()
    const error = await pending
    if (touch && (!boundary || idle || top)) {
      expect(error).toMatch(/Native swipe did not settle.*deadline.*"boundary":(?:true|false)/)
      return
    }
    expect(error).toBeUndefined()
    if (touch) {
      expect(row).toMatchObject({ gestures: [{ globalBoundary: true, settleMs: 32 }] })
      return
    }
    expect(row.lost).toBeLessThanOrEqual(2)
    expect(row.moved).toBe(120)
  }
)

it('requires native completion after releasing the scrollbar drag', () => {
  const source = script('long', 'idle', false)
  const beforeRelease = source.slice(
    source.indexOf("dragTrace.mark('release-request')"),
    source.indexOf("dragTrace.mark('hold-origin')")
  )
  expect(beforeRelease).toContain('dragCompletion.releasing()')
  expect(beforeRelease).toContain('dragCompletion.wait()')
})
