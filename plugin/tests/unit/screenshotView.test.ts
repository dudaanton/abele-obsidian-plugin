import domtoimage from 'dom-to-image-more'
import { TFile } from 'obsidian'

import { scopedVaultWrites } from '@/automations/scopedVaultWrites'
import { ScopeResolver } from '@/ai/ScopeResolver'
/**
 * `screenshot` with a `view` argument: a picture of the script view as it is on screen.
 *
 * The rule the person set: only what is visible. A tab behind another has no box and is
 * refused; a view half scrolled off the top is captured from the window's edge; what is
 * out of sight stays out of the picture. The capture itself is handed in, so the test reads
 * exactly what would have been photographed.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  captureVisible,
  createScreenshotTool,
  visibleRect,
  type VisibleRect,
} from '@/ai/tools/ScreenshotTool'
import { GlobalStore } from '@/stores/GlobalStore'
import type { ScriptViewModel } from '@/views/ScriptView'
import { View, type ViewHost } from '@/scripting/view/View'
import { useVault } from '../helpers/testEnv'

const host: ViewHost = { async open() {}, close() {} }

/** A leaf as the workspace lays it out: a `.view-content` with the teleport target inside. */
function leaf(box: Partial<DOMRect> | null) {
  const content = document.createElement('div')
  content.className = 'view-content'
  const el = document.createElement('div')
  content.appendChild(el)
  document.body.appendChild(content)
  content.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, ...box }) as DOMRect
  return { content, el }
}

const tab = (over: Partial<ScriptViewModel>): ScriptViewModel =>
  ({
    id: 'leaf',
    el: null,
    view: null,
    status: { kind: 'live' },
    saved: null,
    runAgain: () => {},
    ...over,
  }) as ScriptViewModel

let shots: Array<{ el: HTMLElement; rect: VisibleRect }>

it('captures the current painted frame after changing the visible content', async () => {
  const frames: FrameRequestCallback[] = []
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback)
    return frames.length
  })
  const descriptor = Object.getOwnPropertyDescriptor(window, 'require')
  const capturePage = vi.fn(async () => ({ toDataURL: () => 'data:image/png;base64,AAAA' }))
  Object.defineProperty(window, 'require', {
    configurable: true,
    value: () => ({ remote: { getCurrentWebContents: () => ({ capturePage }) } }),
  })
  try {
    const rect = { x: 0, y: 0, width: 300, height: 200 }
    const box = { left: 0, top: 0, right: 300, bottom: 200 }
    const { content } = leaf(box)
    const result = captureVisible(content, rect)
    expect(capturePage).not.toHaveBeenCalled()
    frames.shift()!(0)
    await Promise.resolve()
    expect(capturePage).not.toHaveBeenCalled()
    frames.shift()!(16)
    await expect(result).resolves.toBe('data:image/png;base64,AAAA')
    expect(capturePage).toHaveBeenCalledTimes(1)
    const moved = captureVisible(content, rect)
    const missing = expect(moved).rejects.toThrow('Screenshot area changed before capture')
    frames.shift()!(0)
    content.remove()
    frames.shift()!(16)
    await missing
    expect(capturePage).toHaveBeenCalledTimes(1)
    const redraw = vi.spyOn(domtoimage, 'toPng').mockResolvedValue('data:image/png;base64,BBBB')
    try {
      const connected = leaf(box).content
      capturePage.mockResolvedValueOnce({
        toDataURL: () => 'data:image/png;base64,AAAA',
        getSize: () => ({ width: 0, height: 0 }),
      } as Awaited<ReturnType<typeof capturePage>>)
      const empty = captureVisible(connected, rect)
      frames.shift()!(0)
      frames.shift()!(16)
      const expected = { dataUrl: 'data:image/png;base64,BBBB', redrawn: true }
      await expect(empty).resolves.toEqual(expected)

      vi.useFakeTimers()
      const stalled = captureVisible(connected, rect)
      const redrawn = expect(stalled).resolves.toEqual(expected)
      await vi.advanceTimersByTimeAsync(3000)
      await redrawn
      expect(capturePage).toHaveBeenCalledTimes(2)
    } finally {
      redraw.mockRestore()
    }
  } finally {
    vi.useRealTimers()
    raf.mockRestore()
    if (descriptor) Object.defineProperty(window, 'require', descriptor)
    else Reflect.deleteProperty(window, 'require')
  }
})
const capture = async (el: HTMLElement, rect: VisibleRect) => {
  shots.push({ el, rect })
  return 'data:image/png;base64,AAAA'
}

beforeEach(() => {
  useVault([])
  shots = []
  document.body.innerHTML = ''
  Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true })
})

describe('visibleRect', () => {
  it('clips the element to the window and rounds to whole pixels', () => {
    const { content } = leaf({ left: -20.4, top: 100, right: 900, bottom: 700 })

    expect(visibleRect(content)).toEqual({ x: 0, y: 100, width: 800, height: 500 })
  })

  it('is nothing for an element with no box, or one entirely off screen', () => {
    expect(visibleRect(leaf(null).content)).toBeNull()
    expect(visibleRect(leaf({ left: 0, top: 700, right: 300, bottom: 900 }).content)).toBeNull()
    const detached = document.createElement('div')
    expect(visibleRect(detached)).toBeNull()
  })
})

describe('screenshot of a script view', () => {
  it('captures the visible part of the leaf the view is in, and hands the picture to the agent', async () => {
    const view = new View({ title: 'Feed' }, host, { script: 'Feed script', params: {} })
    const { content, el } = leaf({ left: 300, top: 40, right: 1000, bottom: 640 })
    GlobalStore.getInstance().scriptViews.value = [tab({ view, el })]

    const app = GlobalStore.getInstance().app
    const writes = scopedVaultWrites()
    const create = app.vault.createBinary.bind(app.vault)
    const observed: string[][] = []
    const spy = vi.spyOn(app.vault, 'createBinary').mockImplementation(async (path, data) => {
      observed.push(writes.writers(path))
      return create(path, data)
    })
    const scope = new ScopeResolver()
    const caller = new ScopeResolver()
    scope.setCeiling(caller.snapshot())
    const result = await createScreenshotTool(capture).execute(
      '1',
      { view: 'feed script' },
      undefined,
      {
        app: writes.forChat(app, ['earlier-chat', 'screenshot-chat']),
        interactive: true,
        scope,
      }
    )
    spy.mockRestore()
    expect(observed).toEqual([['earlier-chat', 'screenshot-chat']])

    expect(shots).toHaveLength(1)
    expect(shots[0].el).toBe(content)
    expect(shots[0].rect).toEqual({ x: 300, y: 40, width: 500, height: 560 })
    // Kept in the vault and named in the result, which is where the chat reads it back from
    // to show the person the same picture.
    expect(result.content[0].text).toMatch(
      /^Screenshot saved: Attachments\/Screenshot Feed \d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}\.png$/
    )
    const saved = result.content[0].text.replace('Screenshot saved: ', '')
    expect(GlobalStore.getInstance().app.vault.getAbstractFileByPath(saved)).not.toBeNull()
    expect(scope.isInScope(saved)).toBe(true)
    expect(scope.entries.value).not.toContainEqual({ type: 'file', path: saved })
    expect(caller.isInScope(saved)).toBe(false)
    scope.destroy()
    caller.destroy()
    const injected = result.injectMessages?.[0].content as Array<Record<string, unknown>>
    expect(injected[0].text).toContain('the visible part of the tab, 500×560')
    expect(injected[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,AAAA' },
    })
  })

  it('takes the tab that is on screen when two share a name', async () => {
    const hidden = leaf(null)
    const shown = leaf({ left: 0, top: 0, right: 400, bottom: 300 })
    GlobalStore.getInstance().scriptViews.value = [
      tab({ id: 'a', view: new View({ title: 'Feed' }, host, { script: 'Feed', params: {} }), el: hidden.el }),
      tab({ id: 'b', view: new View({ title: 'Feed' }, host, { script: 'Feed', params: {} }), el: shown.el }),
    ]

    await createScreenshotTool(capture).execute('1b', { view: 'Feed' })

    expect(shots[0].el).toBe(shown.content)
  })

  it('refuses a view that is not on screen, and says why', async () => {
    const view = new View({ title: 'Feed' }, host, { script: 'Feed script', params: {} })
    const { el } = leaf(null)
    GlobalStore.getInstance().scriptViews.value = [tab({ view, el })]

    await expect(createScreenshotTool(capture).execute('2', { view: 'Feed' })).rejects.toThrow(
      'View "Feed" is not on screen'
    )
    expect(shots).toHaveLength(0)
  })

  it('names the open views when the name matches none, like inspect_view does', async () => {
    const view = new View({ title: 'Feed' }, host, { script: 'Feed script', params: {} })
    GlobalStore.getInstance().scriptViews.value = [
      tab({ view, el: leaf(null).el }),
      tab({ id: 'x', status: { kind: 'failed', script: 'Broken', message: 'boom' } } as Partial<ScriptViewModel>),
    ]

    await expect(createScreenshotTool(capture).execute('3', { view: 'nope' })).rejects.toThrow(
      'No script view named "nope". Open: "Feed" (Feed script), "Broken" (failed: boom)'
    )
  })

  it('still needs a path or a view', async () => {
    await expect(createScreenshotTool(capture).execute('4', {})).rejects.toThrow('path or view')
  })

  it('does not go through the vault scope: a view is not a file', async () => {
    const view = new View({ title: 'Feed' }, host, { script: 'Feed script', params: {} })
    const { el } = leaf({ left: 0, top: 0, right: 100, bottom: 100 })
    GlobalStore.getInstance().scriptViews.value = [tab({ view, el })]
    const scope = vi.spyOn(
      (await import('@/ai/ScopeResolver')).ScopeResolver.getInstance(),
      'isInScope'
    )

    await createScreenshotTool(capture).execute('5', { view: 'Feed' })

    expect(scope).not.toHaveBeenCalled()
  })
})

it('captures only the visible file box through the shared capturer', async () => {
  const app = GlobalStore.getInstance().app
  const path = 'Sample.md'
  const file = await app.vault.create(path, 'Sample')
  expect(file).toBeInstanceOf(TFile)
  const { content } = leaf({ left: 100, top: 50, right: 900, bottom: 700 })
  app.workspace.iterateAllLeaves = (visit) => {
    visit({ view: { file, containerEl: content } } as never)
  }

  ScopeResolver.getInstance().addFile(path)
  await createScreenshotTool(capture).execute('file', { path })
  expect(shots).toEqual([{ el: content, rect: { x: 100, y: 50, width: 700, height: 550 } }])
})

it.each(['success', 'error', 'abort'])('restores a hidden tab after %s', async (outcome) => {
  const app = GlobalStore.getInstance().app
  const path = 'Sample hidden.md'
  const file = await app.vault.create(path, 'Sample')
  ScopeResolver.getInstance().addFile(path)
  const previous = leaf({ left: 0, top: 0, right: 400, bottom: 300 })
  const hidden = leaf(null)
  const root = {}
  const parent = {}
  const oldTab = { parent, view: { containerEl: previous.content } }
  const target = {
    parent,
    getRoot: () => root,
    getViewState: () => ({ state: { file: path } }),
    isDeferred: true,
    loadIfDeferred: vi.fn(async () => {}),
    view: { containerEl: hidden.content },
  }
  app.workspace.leftSplit = { collapsed: true } as never
  const sidebar = {
    getRoot: () => app.workspace.leftSplit,
    view: { file, containerEl: leaf(null).content },
  }
  const box = previous.content.getBoundingClientRect
  let active: unknown = oldTab
  hidden.content.getBoundingClientRect = () => active === target ? box() : new DOMRect()
  app.workspace.activeLeaf = oldTab as never
  app.workspace.iterateAllLeaves = (visit) => {
    visit(sidebar as never)
    visit(oldTab as never)
    visit(target as never)
  }
  app.workspace.revealLeaf = vi.fn(async () => {})
  app.workspace.setActiveLeaf = vi.fn((tab) => { active = tab })
  previous.el.tabIndex = 0
  previous.el.focus()

  const mounted = vi.fn()
  if (outcome === 'success') window.setTimeout(() => {
    hidden.content.append(document.createElement('img'))
    mounted()
  }, 400)
  const controller = new AbortController()
  const tool = createScreenshotTool(async (el) => {
    if (outcome === 'success') expect(mounted).toHaveBeenCalled()
    expect(target.loadIfDeferred).toHaveBeenCalledOnce()
    expect(active).toBe(target)
    expect(el).toBe(hidden.content)
    if (outcome === 'error') throw new Error('Sample capture failure')
    if (outcome === 'abort') {
      controller.abort(new Error('Sample cancellation'))
      return new Promise(() => {})
    }
    return 'data:image/png;base64,AAAA'
  })
  const result = tool.execute('hidden', { path }, controller.signal)
  if (outcome === 'success') await result
  else await expect(result).rejects.toThrow(outcome === 'abort' ? 'Sample cancellation' : 'Sample capture failure')
  expect(active).toBe(oldTab)
  expect(document.activeElement).toBe(previous.el)
})

it('bounds image loading and skips the wait once the image is complete', async () => {
  const view = new View({ title: 'Preview' }, host, { script: 'Preview', params: {} })
  const { content, el } = leaf({ left: 0, top: 0, right: 400, bottom: 300 })
  const image = document.createElement('img')
  image.getBoundingClientRect = () => new DOMRect(10, 10, 20, 20)
  image.style.visibility = 'visible'
  Object.defineProperty(image, 'complete', { value: false, configurable: true })
  el.append(image)
  GlobalStore.getInstance().scriptViews.value = [tab({ view, el })]

  vi.useFakeTimers()
  try {
    const tool = createScreenshotTool(capture)
    const pending = tool.execute('image', { view: 'Preview' })
    await vi.advanceTimersByTimeAsync(1999)
    expect(shots).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    await pending
    expect(shots[0].el).toBe(content)
    Object.defineProperty(image, 'complete', { value: true })
    await tool.execute('loaded', { view: 'Preview' })
    expect(shots).toHaveLength(2)
  } finally {
    vi.useRealTimers()
  }
})
