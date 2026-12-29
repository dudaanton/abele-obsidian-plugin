import { expect, it, vi } from 'vitest'
import { phoneSurfaces } from '../e2e/helpers/phoneGestureDelivery'
import { nativeLabelTapArgs, phoneMenu, tapNativeMenuItem } from '../e2e/helpers/nativeMenu'

const windowFrame = 'Window (Main), {{0, 0}, {393, 852}}'
const visibleMenu = [
  windowFrame,
  "Button, {{90, 600}, {250, 50}}, label: 'Open sample'",
  "Button, {{90, 650}, {250, 50}}, label: 'Duplicate sample'",
  "Button, {{90, 900}, {250, 50}}, label: 'Remove sample'",
].join('\n')
const labels = ['Open sample', 'Duplicate sample', 'Remove sample']
const pause = async () => {}

it('reports observed rows when the ancestry-free lookup fails', async () => {
  const driver = vi.fn(async ([command]: string[]) => {
    if (command === 'source') return visibleMenu
    throw Error('driver stopped')
  })
  await expect(tapNativeMenuItem(driver, 'Duplicate sample', labels, pause)).rejects.toThrow(
    /lookup failed.*Duplicate sample.*Visible labels: Open sample, Duplicate sample/
  )
})

it.each([
  { reversed: false, stalled: false, starts: [650] },
  { reversed: true, stalled: false, starts: [550] },
  { reversed: false, stalled: true, starts: [650, 550] },
])(
  'reaches the target with reversed=$reversed and stalled=$stalled',
  async ({ reversed, starts }) => {
    const rows = reversed ? labels.slice(0, 2).reverse() : labels.slice(0, 2)
    let scrolled = false
    const swipeStarts: number[] = []
    const driver = vi.fn(async ([command, , y, , endY]: string[]) => {
      if (command === 'source') {
        const visible = scrolled ? [labels[2], ...rows] : rows
        return [
          windowFrame,
          ...visible.map(
            (label, index) => `Button, {{90, ${525 + index * 100}}, {250, 50}}, label: '${label}'`
          ),
        ].join('\n')
      }
      if (command === 'swipe') {
        swipeStarts.push(Number(y))
        expect(Math.abs(Number(y) - Number(endY))).toBe(100)
        scrolled = swipeStarts.length >= starts.length && starts.at(-1) === Number(y)
        return 'ok'
      }
      if (command === 'exists') return JSON.stringify({ exists: scrolled })
      expect(scrolled).toBe(true)
      return 'ok'
    })
    await tapNativeMenuItem(driver, 'Remove sample', labels, pause)
    expect(swipeStarts).toEqual(starts)
    expect(driver.mock.calls.filter(([[command]]) => command === 'tap')).toHaveLength(1)
  }
)

it.each([true, false])(
  'reports visible labels when a swipe closes the menu: %s',
  async (closes) => {
    let swipes = 0
    const driver = vi.fn(async ([command]: string[]) => {
      if (command === 'source') return closes && swipes ? windowFrame : visibleMenu
      if (command === 'swipe') {
        swipes++
        return 'ok'
      }
      throw new Error('Unexpected native input: ' + command)
    })
    await expect(tapNativeMenuItem(driver, 'Remove sample', labels, pause)).rejects.toThrow(
      `Native menu item "Remove sample" was not reachable after ${closes ? 1 : 5} swipes. Visible labels: Open sample, Duplicate sample | after swipe 1 (up): ${closes ? '(none)' : 'Open sample, Duplicate sample | after swipe 2 (down): Open sample, Duplicate sample'}`
    )
    expect(swipes).toBe(closes ? 1 : 5)
  }
)

it('reports a failed native tap without attempting another gesture', async () => {
  const driver = vi.fn(async ([command]: string[]) => {
    if (command === 'source') return visibleMenu
    if (command === 'exists') return '{"exists":true}'
    throw new Error('element not found')
  })
  await expect(tapNativeMenuItem(driver, 'Duplicate sample', labels, pause)).rejects.toThrow(
    /Native menu tap failed for "Duplicate sample". Visible labels: Open sample, Duplicate sample/
  )
  expect(driver.mock.calls.map(([[command]]) => command)).toEqual(['source', 'exists', 'tap'])
})

it('does not swipe when every menu row is already visible', async () => {
  const driver = vi.fn(async ([command]: string[]) => {
    if (command === 'source') return visibleMenu.replace('900', '700')
    if (command === 'exists') return '{"exists":false}'
    throw new Error('Unexpected native input: ' + command)
  })
  await expect(tapNativeMenuItem(driver, 'Duplicate sample', labels, pause)).rejects.toThrow(
    'was not reachable after 0 swipes'
  )
})

it('taps the checked menu row', async () => {
  const driver = vi.fn(async ([command]: string[]) => {
    if (command === 'source')
      return visibleMenu.replace("label: 'Duplicate sample'", "label: 'Duplicate sample', Selected")
    return command === 'exists' ? '{"exists":true}' : '{}'
  })
  await tapNativeMenuItem(driver, 'Duplicate sample', labels, pause)
  expect(driver.mock.calls.map(([[command]]) => command)).toEqual(['source', 'exists', 'tap'])
})

it.each([false, true])('keeps swipes and taps inside the popover (closes=%s)', async (closes) => {
  const page = [windowFrame, "  Button, {{0, 40}, {100, 40}}, label: 'Open sample'"].join('\n')
  const menu = (target: boolean) =>
    [
      target ? page + "\n  Button, {{0, 85}, {100, 40}}, label: 'Remove sample'" : page,
      '  Popover, {{180, 400}, {200, 200}}',
      "    Button, {{190, 450}, {160, 40}}, label: 'Open sample'",
      "    Button, {{190, 525}, {160, 40}}, label: 'Duplicate sample'",
      target
        ? "    Button, {{190, 420}, {160, 30}}, label: 'Remove sample'"
        : "    Button, {{190, 600}, {160, 40}}, label: 'Remove sample'",
    ].join('\n')
  let swiped = false
  const driver = vi.fn(async (args: string[]) => {
    if (args[0] === 'source') return swiped && closes ? page : menu(swiped)
    if (args[0] === 'swipe') {
      expect(args.slice(1).map(Number)).toEqual([270, 545, 270, 470])
      swiped = true
    } else {
      expect(args).toEqual(['call', '/tap', JSON.stringify({ label: 'Remove sample', index: 1 })])
    }
    return 'ok'
  })
  const press = tapNativeMenuItem(driver, 'Remove sample', labels, pause)
  if (closes) await expect(press).rejects.toThrow(/menu closed after swipe 1/)
  else await press
  expect(swiped).toBe(true)
})

it('scopes a direct label tap to the front menu and preserves the ancestry-free driver path', () => {
  const page = windowFrame + "\n  Button, {{0, 40}, {100, 40}}, label: 'Copy'"
  const menu =
    page + "\n  Menu, {{180, 400}, {200, 200}}\n    Button, {{190, 450}, {160, 40}}, label: 'Copy'"
  expect(nativeLabelTapArgs(menu, 'Copy')).toEqual([
    'call',
    '/tap',
    JSON.stringify({ label: 'Copy', index: 1 }),
  ])
  expect(nativeLabelTapArgs(page, 'Copy')).toEqual(['tap', '--label', 'Copy'])
})

it('reports swipe coordinates and duplicate row frames when native menu ancestry is missing', async () => {
  const toolbar = windowFrame + "\n  Button, {{0, 40}, {100, 40}}, label: 'Open sample'"
  const open =
    toolbar +
    [
      '',
      "  Button, {{90, 525}, {250, 50}}, label: 'Open sample'",
      "  Button, {{90, 625}, {250, 50}}, label: 'Duplicate sample'",
    ].join('\n')
  let swiped = false
  const driver = vi.fn(async ([command]: string[]) => {
    if (command === 'source') return swiped ? toolbar : open
    if (command !== 'swipe' || swiped) throw new Error('Unexpected native input: ' + command)
    swiped = true
    return 'ok'
  })
  await expect(tapNativeMenuItem(driver, 'Remove sample', labels, pause)).rejects.toThrow(
    /ancestry-free swipe 1 \(215,650 -> 215,550\).*Open sample#1 \[90,525,250,50\].*final rows: \(none\)/
  )
})

it('uses the menu occurrence when a header and a menu row have the same title', async () => {
  const driver = vi.fn(async ([command]: string[]) => {
    if (command === 'source')
      return [
        windowFrame,
        "  Button, {{0, 40}, {100, 40}}, label: 'Open sample'",
        "  Button, {{90, 525}, {250, 50}}, label: 'Open sample'",
        "  Button, {{90, 625}, {250, 50}}, label: 'Duplicate sample'",
      ].join('\n')
    return '{"exists":true}'
  })
  await tapNativeMenuItem(driver, 'Open sample', labels, pause)
  expect(driver.mock.calls).toEqual([
    [['source'], 5_000],
    [['call', '/tap', JSON.stringify({ label: 'Open sample', index: 1 })], 5_000],
  ])
})

it.each([true, false])(
  'scrolls and dismisses a flattened native menu with phone surfaces: %s',
  async (withSurfaces) => {
    const names = Array.from({ length: 11 }, (_, i) => `Sample action ${i}`)
    let shifted = false
    const run = vi.fn(async (args: string[]) => {
      if (args[0] === 'source')
        return [
          'Window (Main), {{0, 0}, {428, 926}}',
          ...names.map(
            (name, i) =>
              `  Button, {{98, ${310 + i * 60 - (shifted ? 220 : 0)}}, {250, 62}}, label: '${name}'`
          ),
        ].join('\n')
      if (args[0] === 'swipe') {
        expect(args.slice(1).map(Number)).toEqual([223, 692, 223, 503])
        shifted = true
      } else if (args[0] === 'exists') return '{"exists":true}'
      else expect(args).toEqual(['tap', '--label', names.at(-1)])
      return 'ok'
    })
    const dom = document.createElement('div')
    dom.className = 'menu'
    const scroll = dom.appendChild(document.createElement('div'))
    scroll.className = 'menu-scroll'
    for (const name of names) {
      const row = scroll.appendChild(document.createElement('div'))
      row.className = 'menu-item'
      const title = row.appendChild(document.createElement('span'))
      title.className = 'menu-item-title'
      title.textContent = name
    }
    const entries = new Map()
    const hide = vi.fn(() => entries.clear())
    const app = { nativeChrome: { menus: { menus: entries } } }
    const surfaces = phoneSurfaces(() => [document], app)
    const window = { app, __e2eHost: withSurfaces ? { surfaces } : undefined }
    const menu = phoneMenu(run, {
      async until(expression) {
        expect(new Function('window', `return ${expression}`)(window)).toBeTruthy()
      },
      press: async () => {
        throw Error('A detached mirror is not a tap target')
      },
      run<T>(body: string): T {
        if (body.includes('await '))
          return new Function('window', `return (async () => {${body}})()`)(window)
        return new Function('window', body)(window)
      },
    })
    await menu.open(async () => {
      entries.set(1, { doc: document, menu: { dom, hide, nativeHandle: {} } })
    })
    await menu.choose(names.at(-1)!)
    await menu.dismiss()
    expect(hide).toHaveBeenCalledOnce()
    expect(surfaces.menus()).toHaveLength(0)
    expect(run.mock.calls.filter(([[command]]) => command === 'swipe')).toHaveLength(1)
  }
)
