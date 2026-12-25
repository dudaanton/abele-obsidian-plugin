import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import {
  dismissNativeDialog,
  expandFirstOutlineQuestion,
  openChatSetup,
  revealNativeMenuItem,
  scrollBackToChatMessage,
  waitForUiMatch,
} from '../helpers/chatProbeInteractions'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it('scrolls older bounded pages before measuring a message outside the mounted window', async () => {
  const box = document.createElement('div')
  document.body.append(box)
  let start = 270
  let pages = 0
  let requested = false
  const render = () => {
    box.replaceChildren()
    for (let i = start; i < Math.min(300, start + 90); i++) {
      const row = document.createElement('div')
      row.dataset.messageId = `sample-${i}`
      row.getBoundingClientRect = () => new DOMRect(0, (i - start) * 100 - box.scrollTop, 390, 100)
      box.append(row)
    }
  }
  render()
  box.addEventListener('wheel', () => {
    if (!box.querySelector('[data-message-id="sample-80"]')) requested = true
  })
  // Mount on a later poll, as Vue does after a reader's scroll event.
  const wait = async () => {
    if (requested) {
      requested = false
      start = Math.max(0, start - 30)
      pages++
      render()
    }
  }
  await scrollBackToChatMessage(() => box, 'sample-80', wait)
  expect(pages).toBeGreaterThan(1)
  const target = box.querySelector<HTMLElement>('[data-message-id="sample-80"]')!
  expect(target.getBoundingClientRect().top).toBe(16)
  expect(box.children.length).toBeLessThanOrEqual(90)
})

const nativeMenu = (overflow = 'auto') => {
  const menu = document.createElement('div')
  const scroll = document.createElement('div')
  scroll.style.overflowY = overflow
  const item = document.createElement('div')
  const title = document.createElement('span')
  title.textContent = 'Delete chat'
  item.append(title)
  scroll.append(item)
  menu.append(scroll)
  document.body.append(menu)
  vi.spyOn(scroll, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100, 390, 600))
  vi.spyOn(item, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 800 - scroll.scrollTop, 390, 44)
  )
  // Simulate the browser's hit test, including clipping by the menu's scrollport.
  vi.spyOn(document, 'elementFromPoint').mockImplementation((_x, y) =>
    y >= 100 && y < 700 ? title : null
  )
  return { menu, scroll, item }
}

it('reaches a final menu row below the phone fold through native scrolling', () => {
  const { menu, scroll, item } = nativeMenu()
  expect(revealNativeMenuItem(menu, item)).toBe(true)
  expect(scroll.scrollTop).toBeGreaterThan(0)
})

it('can scroll back to the first row after reaching the final action', () => {
  const { menu, scroll, item } = nativeMenu()
  expect(revealNativeMenuItem(menu, item)).toBe(true)
  const bottom = scroll.scrollTop
  vi.mocked(item.getBoundingClientRect).mockImplementation(
    () => new DOMRect(0, 120 - scroll.scrollTop, 390, 44)
  )
  expect(revealNativeMenuItem(menu, item)).toBe(true)
  expect(scroll.scrollTop).toBeLessThan(bottom)
})

it('cannot make a clipped menu accessible by scrolling an overflow:hidden container', () => {
  const { menu, scroll, item } = nativeMenu('hidden')
  expect(revealNativeMenuItem(menu, item)).toBe(false)
  expect(scroll.scrollTop).toBe(0)
})

it('does not scroll the page surrounding a menu to manufacture reachability', () => {
  const { menu, item } = nativeMenu('visible')
  const page = document.createElement('div')
  page.style.overflowY = 'auto'
  page.append(menu)
  expect(revealNativeMenuItem(menu, item)).toBe(false)
  expect(page.scrollTop).toBe(0)
})

it('rejects a menu row covered by another control even after scrolling', () => {
  const { menu, item } = nativeMenu()
  vi.mocked(document.elementFromPoint).mockReturnValue(document.createElement('button'))
  expect(revealNativeMenuItem(menu, item)).toBe(false)
})

it('rejects a partly clipped row even when its centre can receive a tap', () => {
  const { menu, item } = nativeMenu('hidden')
  vi.mocked(item.getBoundingClientRect).mockReturnValue(new DOMRect(0, 670, 390, 44))
  expect(revealNativeMenuItem(menu, item)).toBe(false)
})

it('executes the browser outline-opening step for a child question', async () => {
  const source = readFileSync('tests/e2e/chatNavigation.e2e.test.ts', 'utf8')
  const start = source.indexOf('    await until(modal)')
  const end = source.indexOf('\n  }\n  const choose', start)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  const step = source
    .slice(start, end)
    .replace('${expandFirstOutlineQuestion.toString()}', expandFirstOutlineQuestion.toString())
  const root = document.createElement('div')
  const question = document.createElement('div')
  question.dataset.question = 'sample-child-question'
  question.className = 'is-collapsed'
  const row = document.createElement('div')
  row.className = 'tree-item-self'
  const toggle = document.createElement('div')
  toggle.className = 'collapse-icon'
  toggle.addEventListener('click', () => question.classList.remove('is-collapsed'))
  row.append(toggle)
  question.append(row)
  root.append(question)
  await runInNewContext(`(async () => {${step}\n})()`, {
    until: async () => true,
    wait: async () => {},
    modal: () => root,
  })
  expect(question.classList.contains('is-collapsed')).toBe(false)
})

it('returns the matched menu element so callers can activate it', async () => {
  const item = document.createElement('div')
  const click = vi.fn()
  item.addEventListener('click', click)
  const match = await waitForUiMatch(
    () => item,
    async () => {},
    1000
  )
  expect(match).toBe(item)
  if (match) match.click()
  expect(click).toHaveBeenCalledOnce()
})

it('opens setup through the accepted header overflow entry', async () => {
  const chat = document.createElement('div')
  const button = document.createElement('button')
  button.setAttribute('aria-label', 'More chat actions')
  const item = document.createElement('div')
  item.className = 'menu-item'
  const title = document.createElement('span')
  title.className = 'menu-item-title'
  title.textContent = 'Access, tools and chat settings'
  item.append(title)
  chat.append(button, item)
  document.body.append(chat)
  const more = vi.fn(),
    setup = vi.fn()
  chat.querySelector('button')!.addEventListener('click', more)
  chat.querySelector('.menu-item')!.addEventListener('click', setup)
  try {
    await openChatSetup(chat, async (find) => !!find())
    expect(more).toHaveBeenCalledOnce()
    expect(setup).toHaveBeenCalledOnce()
  } finally {
    chat.remove()
  }
})

it('dismisses a native dialog through Escape without assuming close-button markup', () => {
  const root = document.createElement('div')
  const listener = vi.fn()
  document.body.addEventListener('keydown', listener)
  try {
    dismissNativeDialog(root)
    expect(listener).toHaveBeenCalledOnce()
    expect(listener.mock.calls[0][0]).toMatchObject({
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
    })
  } finally {
    document.body.removeEventListener('keydown', listener)
  }
})

it('accepts a fractional device pixel left by a snapped native scroll', () => {
  const { menu, scroll, item } = nativeMenu()
  vi.mocked(item.getBoundingClientRect).mockImplementation(
    () => new DOMRect(0, 800.5 - Math.floor(scroll.scrollTop), 390, 44)
  )
  expect(revealNativeMenuItem(menu, item)).toBe(true)
})

it('accepts a subpixel window remainder when the row centre is reachable', () => {
  const { menu, item } = nativeMenu('visible')
  vi.mocked(item.getBoundingClientRect).mockReturnValue(
    new DOMRect(0, 100, 390, window.innerHeight - 99.5)
  )
  expect(revealNativeMenuItem(menu, item)).toBe(true)
})
