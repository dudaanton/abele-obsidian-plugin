import { expect, it, vi } from 'vitest'
import { phoneGestureDelivery } from '../e2e/helpers/phoneGestureDelivery'

function page() {
  const listeners = new Map<string, (event: Event) => void>()
  const document = {
    visibilityState: 'visible',
    hasFocus: () => false,
    activeElement: { tagName: 'BODY' },
    elementFromPoint: () => ({ tagName: 'BUTTON' }),
    addEventListener: (name: string, listener: (event: Event) => void) =>
      listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
  } as unknown as Document
  const dispatch = (name: string, trusted: boolean) =>
    listeners.get(name)?.({ isTrusted: trusted, type: name } as Event)
  return { document, dispatch, listeners }
}

it('retries one acknowledged tap whose page received no trusted event', async () => {
  const { document, dispatch, listeners } = page()
  const send = vi.fn(async () => {
    if (send.mock.calls.length === 2) dispatch('touchstart', true)
  })
  await phoneGestureDelivery('tap', 20, 30, send, document, async () => {})
  expect(send).toHaveBeenCalledTimes(2)
  expect(listeners.size).toBe(0)
})

it('checks for a native alert before retrying a touch with no page receipt', async () => {
  const { document, dispatch } = page()
  const actions: string[] = []
  const send = vi.fn(async () => {
    actions.push('send')
    if (send.mock.calls.length === 2) dispatch('touchstart', true)
  })
  const check = vi.fn(async () => {
    actions.push('alert')
  })
  await phoneGestureDelivery('tap', 20, 30, send, document, async () => {}, undefined, check)
  expect(actions).toEqual(['send', 'alert', 'send'])
})

it('requires pointer receipt for a pinch and checks the alert before replay', async () => {
  const { document, dispatch } = page()
  const send = vi.fn(async () => {
    if (send.mock.calls.length === 2) dispatch('pointerdown', true)
  })
  const check = vi.fn(async () => {})
  await phoneGestureDelivery('pinch', 20, 30, send, document, async () => {}, undefined, check)
  expect(check).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledTimes(2)
})

it('does not replay a first tap delivered during the retry delay', async () => {
  const { document, dispatch } = page()
  const send = vi.fn(async () => ({ ok: true }))
  const pause = vi.fn(async (ms: number) => {
    if (ms === 250) dispatch('touchstart', true)
  })
  await expect(phoneGestureDelivery('tap', 20, 30, send, document, pause)).resolves.toEqual({
    ok: true,
  })
  expect(send).toHaveBeenCalledOnce()
  expect(pause).toHaveBeenCalledWith(250)
})

it('ignores synthetic events and reports undelivered input after one retry', async () => {
  const { document, dispatch } = page()
  const send = vi.fn(async () => dispatch('click', false))
  await expect(phoneGestureDelivery('tap', 20, 30, send, document, async () => {})).rejects.toThrow(
    /tap.*not delivered.*visible.*BODY.*BUTTON/
  )
  expect(send).toHaveBeenCalledTimes(2)
})

it('reports the keyboard height when native input never reaches the page', async () => {
  const { document } = page()
  Object.defineProperty(document, 'defaultView', {
    value: { innerHeight: 926, visualViewport: { offsetTop: 0, height: 510 } },
  })
  await expect(
    phoneGestureDelivery(
      'swipe',
      214,
      826,
      async () => {},
      document,
      async () => {}
    )
  ).rejects.toThrow(/keyboardHeight":416/)
})

it('does not replay a gesture when its transport result is unknown', async () => {
  const { document } = page()
  const send = vi.fn(async () => {
    throw new Error('lost reply')
  })
  await expect(phoneGestureDelivery('longpress', 20, 30, send, document)).rejects.toThrow(
    'lost reply'
  )
  expect(send).toHaveBeenCalledOnce()
})

it('accepts trusted input delivered inside a same-origin reader frame', async () => {
  const { document } = page()
  const frame = window.document.createElement('iframe')
  document.elementFromPoint = () => frame
  let receive: ((event: Event) => void) | undefined
  Object.defineProperty(frame, 'contentDocument', {
    value: {
      addEventListener: (name: string, listener: (event: Event) => void) => {
        if (name === 'touchstart') receive = listener
      },
      removeEventListener: () => {},
    },
  })
  const send = vi.fn(async () => {
    receive?.({ isTrusted: true } as Event)
  })
  await phoneGestureDelivery('tap', 20, 30, send, document)
  expect(send).toHaveBeenCalledOnce()
})

it('receives input in a reader document behind closed shadow roots', async () => {
  const { document } = page()
  const frame = page()
  document.elementFromPoint = () =>
    ({
      tagName: 'FOLIATE-VIEW-TEST',
      renderer: { getContents: () => [{ doc: frame.document }] },
    }) as unknown as Element
  const send = vi.fn(async () => frame.dispatch('touchstart', true))
  await phoneGestureDelivery('tap', 20, 30, send, document)
  expect(send).toHaveBeenCalledOnce()
  expect(frame.listeners.size).toBe(0)
})

it('waits for a trusted click without replaying a delivered click-bound tap', async () => {
  const { document, dispatch } = page()
  const send = vi.fn(async () => dispatch('touchstart', true))
  const pause = vi.fn(async () => {
    dispatch('click', true)
  })
  await phoneGestureDelivery('tap', 20, 30, send, document, pause, 'click')
  expect(send).toHaveBeenCalledOnce()
  expect(pause).toHaveBeenCalled()
})

it('reports a missing click without replaying the delivered touch', async () => {
  const { document, dispatch } = page()
  const send = vi.fn(async () => dispatch('touchstart', true))
  await expect(
    phoneGestureDelivery('tap', 20, 30, send, document, async () => {}, 'click')
  ).rejects.toThrow(/click not delivered/)
  expect(send).toHaveBeenCalledOnce()
})
