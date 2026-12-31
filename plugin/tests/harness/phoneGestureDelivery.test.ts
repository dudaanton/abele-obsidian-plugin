import { expect, it, vi } from 'vitest'
import {
  phoneGestureDelivery,
  phonePages,
  phoneSurfaces,
} from '../e2e/helpers/phoneGestureDelivery'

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
    receive?.({ isTrusted: true, type: 'touchstart' } as Event)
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

it('discovers one document on a shared page', () => {
  const main = page()
  expect(phonePages(main.document)).toEqual([main.document])
})

it.each(['tap', 'longpress', 'swipe', 'pinch'] as const)(
  'accepts a trusted %s in the open drawer and detaches all three listeners',
  async (gesture) => {
    const main = page(),
      left = page(),
      right = page()
    const workspace = {
      leftSplit: { collapsed: true, containerEl: { ownerDocument: left.document } },
      rightSplit: { collapsed: false, containerEl: { ownerDocument: right.document } },
    }
    Object.assign(main.document, { defaultView: { app: { workspace } } })
    const docs = phonePages(main.document)
    expect(docs).toHaveLength(3)
    const send = vi.fn(async () => {
      for (const item of [left, right, main]) expect(item.listeners.size).toBeGreaterThan(0)
      right.dispatch('touchstart', true)
    })
    await phoneGestureDelivery(gesture, 20, 30, send, docs, async () => {})
    expect(send).toHaveBeenCalledOnce()
    for (const item of [left, right, main]) expect(item.listeners.size).toBe(0)
  }
)

it('reports the settings hit and focus and rejects an unrelated tap in that document', async () => {
  const main = page(),
    drawer = page(),
    settings = page()
  Object.assign(settings.document, { activeElement: { tagName: 'INPUT' } })
  Object.assign(settings.document.elementFromPoint(20, 30)!, { tagName: 'LABEL' })
  Object.assign(main.document, {
    defaultView: {
      app: {
        setting: { activeTab: { containerEl: { ownerDocument: settings.document } } },
        workspace: {
          iterateAllLeaves: (visit: (leaf: unknown) => void) =>
            visit({ view: { containerEl: { ownerDocument: drawer.document } } }),
        },
      },
    },
  })
  const send = async () =>
    settings.listeners.get('click')?.({
      isTrusted: true,
      type: 'click',
      target: { ownerDocument: settings.document },
    } as unknown as Event)
  await expect(
    phoneGestureDelivery('tap', 20, 30, send, phonePages(main.document), async () => {})
  ).rejects.toThrow(/"watchedDocuments":3.*"active":"INPUT","hit":"LABEL"/)
})

it.each([undefined, 'click'] as const)('rejects a covered page receipt (%s)', async (required) => {
  const drawer = page()
  const main = page()
  const send = vi.fn(async () => main.dispatch('click', true))
  await expect(
    phoneGestureDelivery(
      'tap',
      20,
      30,
      send,
      [drawer.document, main.document],
      async () => {},
      required
    )
  ).rejects.toThrow(/not delivered to page/)
  expect(send).toHaveBeenCalledOnce()
  expect(main.listeners.size + drawer.listeners.size).toBe(0)
})

it('queries drawer controls and open native menu items in their own pages', () => {
  const drawer = document.implementation.createHTMLDocument()
  const chat = drawer.body.appendChild(drawer.createElement('section'))
  const menu = document.createElement('div')
  const item = menu.appendChild(document.createElement('button'))
  const entries = new Map([[1, { doc: drawer, menu: { nativeHandle: {}, dom: menu } }]])
  const surfaces = phoneSurfaces(() => [drawer, document], {
    nativeChrome: { menus: { menus: entries } },
  })
  expect(surfaces.query('section')).toBe(chat)
  expect(surfaces.menus()[0].querySelector('button')).toBe(item)
  entries.clear()
  expect(surfaces.menus()).toHaveLength(0)
})

it('dismisses the page menu through an outside press and waits for the sheet to leave', async () => {
  const menu = document.body.appendChild(document.createElement('div'))
  menu.className = 'menu'
  const outside = () => setTimeout(() => menu.remove(), 10)
  document.body.addEventListener('mousedown', outside)
  try {
    const surfaces = phoneSurfaces(() => [document], {})
    await surfaces.hideMenus()
    expect(menu.isConnected).toBe(false)
  } finally {
    document.body.removeEventListener('mousedown', outside)
    menu.remove()
  }
})

it.each([false, true])(
  'dismisses a phone menu with a preceding backdrop: %s',
  async (preceding) => {
    const menu = document.body.appendChild(document.createElement('div'))
    menu.className = 'menu'
    const backdrop = document.body.appendChild(document.createElement('div'))
    backdrop.className = 'suggestion-bg'
    if (preceding) {
      menu.classList.add('mod-sheet')
      menu.before(backdrop)
    }
    backdrop.addEventListener('click', () => {
      menu.remove()
      backdrop.remove()
    })
    try {
      await phoneSurfaces(() => [document], {}).hideMenus()
      expect(menu.isConnected).toBe(false)
    } finally {
      menu.remove()
      backdrop.remove()
    }
  },
  10000
)

it('waits for the native host to unregister a dismissed drawer menu', async () => {
  const dom = document.createElement('div')
  const entries = new Map()
  const hide = vi.fn(() => setTimeout(() => entries.clear(), 10))
  entries.set(1, { doc: document, menu: { dom, nativeHandle: {}, hide } })
  const surfaces = phoneSurfaces(() => [document], { nativeChrome: { menus: { menus: entries } } })
  await surfaces.hideMenus()
  expect(hide).toHaveBeenCalledOnce()
  expect(surfaces.menus()).toHaveLength(0)
})

it('finds actionable items in detached native menus and in page menus', () => {
  const drawer = document.implementation.createHTMLDocument()
  const dom = drawer.createElement('div')
  const item = dom.appendChild(drawer.createElement('div'))
  item.className = 'menu-item'
  const page = drawer.body.appendChild(drawer.createElement('div'))
  page.className = 'menu'
  const other = page.appendChild(item.cloneNode(true))
  const menu = { nativeHandle: {}, dom }
  const menus = new Map([[1, { doc: drawer, menu }]])
  const surfaces = phoneSurfaces(() => [document, drawer], { nativeChrome: { menus: { menus } } })
  expect(surfaces.menuItems()).toEqual([item, other])
  menus.clear()
  expect(surfaces.menuItems()).toEqual([other])
})

it('follows chat controls into the drawer while dialogs remain on the main page', () => {
  const main = document.implementation.createHTMLDocument()
  const drawer = document.implementation.createHTMLDocument()
  const surfaces = phoneSurfaces(() => [drawer, main], {})
  const chat = main.body.appendChild(main.createElement('section'))
  chat.className = 'abele-ai-chat'
  const prompt = main.body.appendChild(main.createElement('input'))
  expect(surfaces.querySelector('.abele-ai-chat')?.ownerDocument).toBe(main)
  drawer.body.appendChild(drawer.adoptNode(chat))
  expect(surfaces.querySelector('.abele-ai-chat')?.ownerDocument).toBe(drawer)
  expect(surfaces.querySelectorAll('input')).toEqual([prompt])
})

it('uses the host page presentation of the same menu for DOM layout checks', () => {
  const dom = document.createElement('div')
  const menu = {
    nativeHandle: {},
    dom,
    hide: vi.fn(),
    setUseNativeMenu: vi.fn(),
    showAtPosition: vi.fn(),
  }
  const menus = new Map([[1, { doc: document, menu }]])
  const surfaces = phoneSurfaces(() => [document], { nativeChrome: { menus: { menus } } })
  surfaces.showMenuForMeasurement()
  expect(menu.hide).toHaveBeenCalledOnce()
  expect(menu.setUseNativeMenu).toHaveBeenCalledWith(false)
  expect(menu.showAtPosition).toHaveBeenCalledWith(expect.anything(), document)
})

it('reads one newly opened menu without mixing in the registered view actions', () => {
  const menu = (title: string) => {
    const dom = document.createElement('div')
    const row = dom.appendChild(document.createElement('div'))
    row.className = 'menu-item'
    row.textContent = title
    return { doc: document, menu: { nativeHandle: {}, dom } }
  }
  const entries = new Map([[1, menu('View')]])
  const surfaces = phoneSurfaces(() => [document], { nativeChrome: { menus: { menus: entries } } })
  const before = surfaces.menus()
  entries.set(2, menu('Word'))
  expect(surfaces.openedMenu(before)?.textContent).toBe('Word')
})

it.each([true, false])(
  'keeps hit tests local and translates only native sheet gestures (%s)',
  async (sheet) => {
    const surface = page()
    const body = document.createElement('body')
    body.classList.toggle('is-native-sheet', sheet)
    Object.assign(surface.document, {
      body,
      defaultView: { innerHeight: 700, screen: { height: 760 } },
    })
    const hit = vi.spyOn(surface.document, 'elementFromPoint')
    const send = vi.fn(async (_offset: number) => surface.dispatch('touchstart', true))
    await phoneGestureDelivery('tap', 32, 90, send, surface.document, async () => {})
    expect(hit).toHaveBeenLastCalledWith(32, 90)
    expect(send).toHaveBeenCalledExactlyOnceWith(sheet ? 60 : 0)
  }
)

it('checks the exact registered menu and every title before changing its presentation', () => {
  const dom = document.createElement('div')
  const row = dom.appendChild(document.createElement('div'))
  row.className = 'menu-item'
  const title = row.appendChild(document.createElement('span'))
  title.className = 'menu-item-title'
  title.textContent = 'Sample'
  const menu = {
    nativeHandle: {},
    dom,
    hide: vi.fn(),
    setUseNativeMenu: vi.fn(),
    showAtPosition: vi.fn(),
  }
  const menus = new Map([[1, { doc: document, menu }]])
  const surfaces = phoneSurfaces(() => [document], { nativeChrome: { menus: { menus } } })
  expect(() => surfaces.showMenuForMeasurement(dom, ['Sample', 'Missing'])).toThrow()
  expect(() => surfaces.showMenuForMeasurement(dom, ['Different'])).toThrow()
  expect(() => surfaces.showMenuForMeasurement(row, ['Sample'])).toThrow()
  expect(menu.hide).not.toHaveBeenCalled()
  surfaces.showMenuForMeasurement(dom, ['Sample'])
  expect(menu.hide).toHaveBeenCalledOnce()
})

it.each(['none', 'other document', 'other target'] as const)(
  'replays an acknowledged tap only with no document receipt (%s)',
  async (delivery) => {
    const front = page()
    const back = page()
    const pages = () => [front.document, back.document]
    const send = vi.fn(async () => {
      if (send.mock.calls.length === 2) front.dispatch('click', true)
      else if (delivery === 'other document') back.dispatch('touchend', true)
      else if (delivery === 'other target')
        front.listeners.get('touchstart')?.({ isTrusted: true, type: 'touchstart' } as Event)
    })
    const result = () =>
      phoneGestureDelivery('tap', 20, 30, send, pages(), async () => {}, 'click', undefined, pages)
    if (delivery === 'none') await expect(result()).resolves.toBeUndefined()
    else await expect(result()).rejects.toThrow(/not delivered/)
    expect(send).toHaveBeenCalledTimes(delivery === 'none' ? 2 : 1)
    expect(front.listeners.size + back.listeners.size).toBe(0)
  }
)
