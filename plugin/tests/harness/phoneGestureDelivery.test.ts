import { expect, it, vi } from 'vitest'
import { phoneGestureDelivery } from '../e2e/helpers/phoneGestureDelivery'

function page() {
  const listeners = new Map<string, (event: Event) => void>()
  const hit = { tagName: 'BUTTON', contains: (target: unknown) => target === hit }
  const document = {
    visibilityState: 'visible',
    hasFocus: () => false,
    activeElement: { tagName: 'BODY' },
    elementFromPoint: () => hit,
    addEventListener: (name: string, listener: (event: Event) => void) =>
      listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
  } as unknown as Document
  Object.assign(hit, { ownerDocument: document })
  const dispatch = (name: string, trusted: boolean) =>
    listeners.get(name)?.({ isTrusted: trusted, type: name, target: hit } as unknown as Event)
  return { document, dispatch, listeners }
}

it('rejects a trusted click on an unrelated target without replay', async () => {
  const { document, listeners } = page()
  const send = vi.fn(async () =>
    listeners.get('click')?.({
      isTrusted: true,
      type: 'click',
      target: window.document.createElement('button'),
    } as unknown as Event)
  )
  await expect(
    phoneGestureDelivery('tap', 20, 30, send, document, async () => {}, 'click')
  ).rejects.toThrow(/not delivered/)
  expect(send).toHaveBeenCalledOnce()
})

it('waits for viewport motion even when the hit element stays the same', async () => {
  const { document, dispatch } = page()
  const viewport = { offsetTop: 0, height: 600, offsetLeft: 0, width: 390, scale: 1 }
  Object.defineProperty(document, 'defaultView', { value: { visualViewport: viewport } })
  let waits = 0
  let sentAt = 0
  await phoneGestureDelivery(
    'tap',
    20,
    30,
    async () => {
      sentAt = waits
      dispatch('click', true)
    },
    document,
    async () => {
      waits++
      if (waits <= 5) viewport.height += 10
    },
    'click'
  )
  expect(sentAt).toBeGreaterThanOrEqual(8)
})

it('fails one acknowledged tap whose page received no trusted event', async () => {
  const { document, dispatch, listeners } = page()
  const send = vi.fn(async () => dispatch('touchstart', false))
  await expect(phoneGestureDelivery('tap', 20, 30, send, document, async () => {})).rejects.toThrow(
    /not delivered/
  )
  expect(send).toHaveBeenCalledOnce()
  expect(listeners.size).toBe(0)
})

it('checks for a native alert after one touch with no page receipt', async () => {
  const { document } = page()
  const actions: string[] = []
  const send = vi.fn(async () => {
    actions.push('send')
  })
  const check = vi.fn(async () => {
    actions.push('alert')
  })
  await expect(
    phoneGestureDelivery('tap', 20, 30, send, document, async () => {}, undefined, check)
  ).rejects.toThrow(/not delivered/)
  expect(actions).toEqual(['send', 'alert'])
})

it('requires pointer receipt for a pinch and checks the alert without replay', async () => {
  const { document } = page()
  const send = vi.fn(async () => {})
  const check = vi.fn(async () => {})
  await expect(
    phoneGestureDelivery('pinch', 20, 30, send, document, async () => {}, undefined, check)
  ).rejects.toThrow(/not delivered/)
  expect(check).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledOnce()
})

it('does not replay a first tap delivered after the driver reply', async () => {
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

it('ignores synthetic events and reports undelivered input without replay', async () => {
  const { document, dispatch } = page()
  const send = vi.fn(async () => dispatch('click', false))
  await expect(phoneGestureDelivery('tap', 20, 30, send, document, async () => {})).rejects.toThrow(
    /tap.*not delivered.*visible.*BODY.*BUTTON/
  )
  expect(send).toHaveBeenCalledOnce()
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
  const view = {
    tagName: 'FOLIATE-VIEW-TEST',
    renderer: { getContents: () => [{ doc: frame.document }] },
  } as unknown as Element
  document.elementFromPoint = () => view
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

it('waits for a stable hit target and sends an undelivered gesture only once', async () => {
  const { document } = page()
  const first = { tagName: 'BUTTON' }
  const second = { tagName: 'BUTTON' }
  let hit = first
  document.elementFromPoint = () => hit as Element
  const send = vi.fn(async () => {})
  let waits = 0
  const pause = vi.fn(async () => {
    waits++
    if (waits === 1) hit = second
  })
  await expect(phoneGestureDelivery('tap', 20, 30, send, document, pause)).rejects.toThrow(
    /not delivered/
  )
  expect(waits).toBeGreaterThanOrEqual(3)
  expect(send).toHaveBeenCalledOnce()
})
