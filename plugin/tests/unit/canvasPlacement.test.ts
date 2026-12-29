import { afterEach, expect, it, vi } from 'vitest'
import {
  canvasChrome,
  menuItem,
  pressMenuItem,
  type CanvasChromeDriver,
} from '../e2e/helpers/canvasChrome'

function fixture(blocked = false, withFrameName = false) {
  const stage = document.createElement('div')
  document.body.append(stage)
  let naming: string | null = withFrameName ? 'frame' : null
  if (withFrameName) {
    const label = document.createElement('div')
    label.className = 'abele-canvas-frame__label'
    label.setAttribute('contenteditable', 'true')
    label.addEventListener('blur', () => {
      naming = null
    })
    stage.append(label)
    label.focus()
  }
  stage.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 390, bottom: 600, width: 390, height: 600 }) as DOMRect
  const viewer = {
    stage,
    camera: { x: 0, y: 0, zoom: 1 },
    graph: { nodes: [{ x: -100, y: -100, width: 1000, height: 1000 }] },
    setCamera(camera: { x: number; y: number; zoom: number }) {
      this.camera = camera
      if (camera.x > 900) stage.querySelector('.abele-canvas-frame__label')?.remove()
    },
  }
  vi.stubGlobal('innerWidth', 390)
  vi.stubGlobal('innerHeight', 600)
  vi.spyOn(document, 'elementFromPoint').mockImplementation(() => (blocked ? null : stage))
  const at = vi.fn(async (_point: number[]) => {})
  const driver: CanvasChromeDriver = {
    run: <T>(body: string): T =>
      new Function('view', body)(() => ({
        viewer,
        editor: { controls: { tool: () => 'card', naming: () => naming } },
        contentEl: stage,
      })),
    press: async () => {},
    at,
    until: async () => {},
    phone: true,
  }
  return { chrome: canvasChrome(driver), viewer, at, naming: () => naming }
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})
it('moves beyond a populated phone canvas and verifies room for the whole card', async () => {
  const { chrome, viewer, at } = fixture()
  await chrome.put('Add text card')
  expect(viewer.camera.x).toBeGreaterThan(900)
  expect(at).toHaveBeenCalledOnce()
  expect(at.mock.calls[0]).toEqual([chrome.roomFor(260, 120)])
})
it('fails clearly without sending a tap when the visible stage is covered', async () => {
  const { chrome, at } = fixture(true)
  await expect(chrome.put('Add text card')).rejects.toThrow('No verified free area')
  expect(at).not.toHaveBeenCalled()
})
it('pans to a verified visible point when a new frame fills the stage', async () => {
  const { chrome, viewer } = fixture()
  const spot = await chrome.verifiedEmptySpotInSight()
  expect(viewer.camera.x).toBeGreaterThan(900)
  expect(spot).toEqual(chrome.emptySpotInSight())
})
it('reports a covered stage before a naming gesture uses its coordinates', async () => {
  const { chrome } = fixture(true)
  await expect(chrome.verifiedEmptySpotInSight()).rejects.toThrow('No reachable canvas point')
})
it('finishes a focused frame name before panning its label out of view', async () => {
  const { chrome, naming } = fixture(false, true)
  await chrome.verifiedEmptySpotInSight()
  expect(naming()).toBeNull()
})

vi.mock('../e2e/helpers/phone', () => ({ driverAsync: vi.fn() }))

it('waits for native rows and swipes within the menu before tapping a hidden item once', async () => {
  const { driverAsync } = await import('../e2e/helpers/phone')
  const driver = vi.mocked(driverAsync)
  driver.mockClear()
  const dom = document.createElement('div')
  for (const label of ['Open sample', 'Duplicate sample', 'Remove sample']) {
    const item = dom.appendChild(document.createElement('div'))
    item.className = 'menu-item'
    const title = item.appendChild(document.createElement('span'))
    title.className = 'menu-item-title'
    title.textContent = label
  }
  const entries = new Map([[1, { menu: { nativeHandle: {}, dom } }]])
  vi.stubGlobal('app', { nativeChrome: { menus: { menus: entries } } })
  let sources = 0
  let scrolled = false
  const windowFrame = 'Window, {{0, 0}, {393, 852}}'
  const firstRows =
    "Button, {{90, 600}, {250, 50}}, label: 'Open sample'\nButton, {{90, 650}, {250, 50}}, label: 'Duplicate sample'"
  const lastRow = "Button, {{90, 650}, {250, 50}}, label: 'Remove sample'"
  driver.mockImplementation(async ([command]) => {
    if (command === 'source') {
      if (++sources === 1) return windowFrame
      return windowFrame + '\n' + (scrolled ? lastRow : firstRows)
    }
    if (command === 'exists') return JSON.stringify({ exists: scrolled })
    if (command === 'swipe') {
      scrolled = true
      return 'ok'
    }
    if (!scrolled) throw new Error('element not found')
    return 'ok'
  })
  const press = vi.fn()
  const run = <T>(body: string): T => new Function(body)()
  const until = async (expression: string) => {
    expect(run('return ' + expression)).toBeTruthy()
  }
  try {
    await pressMenuItem({ run, until, press, phone: true }, 'Remove sample')
    const gestures = driver.mock.calls
      .map(([args]) => args)
      .filter(([command]) => ['swipe', 'tap'].includes(command))
    expect(gestures).toEqual([
      ['swipe', '215', '675', '215', '625'],
      ['tap', '--label', 'Remove sample'],
    ])
    expect(press).not.toHaveBeenCalled()
  } finally {
    driver.mockReset()
  }
})

it('finds an action in the open native canvas menu with no page menu', async () => {
  const dom = document.createElement('div')
  const item = dom.appendChild(document.createElement('div'))
  item.className = 'menu-item'
  const title = item.appendChild(document.createElement('span'))
  title.className = 'menu-item-title'
  title.textContent = 'Duplicate'
  const entries = new Map([[1, { menu: { nativeHandle: {}, dom } }]])
  vi.stubGlobal('app', { nativeChrome: { menus: { menus: entries } } })
  const find = new Function('return ' + menuItem('Duplicate'))
  expect(find()).toBe(item)
  const { driverAsync } = await import('../e2e/helpers/phone')
  const driver = vi.mocked(driverAsync)
  driver.mockClear()
  driver
    .mockResolvedValueOnce(
      "Window, {{0, 0}, {400, 800}}\nButton, {{90, 600}, {250, 50}}, label: 'Duplicate'"
    )
    .mockResolvedValueOnce('{"exists":true}')
    .mockResolvedValueOnce('ok')
  const press = vi.fn()
  const run = <T>(body: string): T => new Function(body)()
  const until = async (expression: string) => {
    expect(run('return ' + expression)).toBeTruthy()
  }
  await pressMenuItem({ run, until, press, phone: true }, 'Duplicate')
  expect(driver.mock.calls.filter(([args]) => args[0] === 'tap').map(([args]) => args)).toEqual([
    ['tap', '--label', 'Duplicate'],
  ])
  expect(press).not.toHaveBeenCalled()
  entries.clear()
  expect(find()).toBeUndefined()
})

it.each([
  ['Delete selected card', 'Remove from canvas'],
  ['Delete canvas selection', 'Delete'],
])('chooses the available menu action for %s', async (action, label) => {
  const menu = document.createElement('div')
  menu.className = 'menu'
  const row = menu.appendChild(document.createElement('div'))
  row.className = 'menu-item'
  const title = row.appendChild(document.createElement('span'))
  title.className = 'menu-item-title'
  title.textContent = label
  const press = vi.fn(async (expression: string) => {
    if (expression.includes('abele-canvas-chrome__picked')) document.body.append(menu)
    else expect(new Function('return ' + expression)()).toBe(row)
  })
  const chrome = canvasChrome({
    run: <T>(body: string): T => new Function(body)(),
    until: async (expression) => {
      expect(new Function('return ' + expression)()).toBeTruthy()
    },
    press,
    at: async () => {},
    phone: false,
  })
  await chrome.click(action)
  expect(press).toHaveBeenCalledTimes(2)
})
