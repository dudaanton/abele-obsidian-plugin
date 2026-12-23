import { trackMigration } from '../helpers/migrateView'
/**
 * The canvas's controls answer a finger. The canvas under them cancels every touch, so the page
 * does not scroll under a pen; a touch on a control used to be cancelled too, and a cancelled
 * touch never becomes a tap, so on a phone or a tablet no tool, menu or undo could be pressed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { TFile } from 'obsidian'
import CanvasChrome from '@/components/canvas/CanvasChrome.vue'
import { CanvasEditor } from '@/canvas/Editor'
import { CanvasViewer } from '@/canvas/Viewer'
import { CanvasDocument } from '@/canvas/documentRegistry'
import { emptyCanvas } from '@/canvas/core/model'
import { initializeLocale } from '../helpers/i18n'
import { streamCUI } from '@/i18n/streamCLabels'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((fn) => fn()))
afterEach(() => initializeLocale('en'))
afterEach(() => vi.unstubAllGlobals())

function canvas(connection = false) {
  const el = document.createElement('div')
  document.body.append(el)
  const viewer = new CanvasViewer(el, {
    theme: () => ({
      paper: 'white',
      card: 'white',
      text: 'black',
      border: 'gray',
      accent: 'blue',
      muted: 'gray',
      font: 'sans-serif',
      size: 16,
      lineHeight: 1.4,
      presets: [],
    }),
    assets: async () => ({}),
    cards: { sync: () => new Set(), destroy: () => {} },
    openNode: () => {},
  })
  const file = Object.assign(new TFile(), { path: 'sample.canvas' })
  const graph = emptyCanvas()
  if (connection) {
    graph.nodes.push(
      { id: 'alpha', type: 'text', text: 'Start', x: 0, y: 0, width: 100, height: 100 },
      { id: 'beta', type: 'text', text: 'End', x: 200, y: 0, width: 100, height: 100 }
    )
    graph.edges.push({ id: 'link', fromNode: 'alpha', toNode: 'beta' })
  }
  const snapshot = { graph, revision: 'initial' }
  viewer.load(graph)
  const doc = new CanvasDocument(
    file,
    snapshot,
    async () => snapshot,
    () => false,
    () => {}
  )
  const editor = new CanvasEditor(viewer, {
    document: () => doc,
    publish: async () => {},
    history: async () => {},
    pickFile: async () => null,
    pickLink: async () => null,
    confirmDiscard: async () => true,
    handoffChoice: async () => 'stay',
    notice: () => {},
  })
  const spot = document.createElement('div')
  viewer.stage.append(spot)
  const wrapper = mount(CanvasChrome, { props: { editor, viewer }, attachTo: spot })
  cleanups.push(() => {
    wrapper.unmount()
    editor.destroy()
    viewer.destroy()
    el.remove()
  })
  return { viewer, editor, wrapper, doc }
}

describe('the canvas controls under a finger', () => {
  it('leaves a focused connection label when a cancelled canvas touch lands outside it', async () => {
    const { viewer, editor, wrapper, doc } = canvas(true)
    editor.controls.editLabel('link')
    await vi.waitFor(() => expect(wrapper.find('.abele-canvas-chrome__label').exists()).toBe(true))
    const label = wrapper.get('.abele-canvas-chrome__label').element as HTMLElement
    label.innerText = 'Next step'
    label.focus()
    expect(document.activeElement).toBe(label)
    const start = new TouchEvent('touchstart', { bubbles: true, cancelable: true })
    viewer.stage.dispatchEvent(start)
    expect(start.defaultPrevented).toBe(true)
    expect(document.activeElement).not.toBe(label)
    await vi.waitFor(() => expect(editor.controls.labelling()).toBeNull())
    expect(doc.session.graph.edges.find((edge) => edge.id === 'link')?.label).toBe('Next step')
  })
  it('keeps Pen reachable in a narrow desktop row with and without its colour strip', async () => {
    let resized: ResizeObserverCallback = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resized = callback
        }
        observe() {}
        disconnect() {}
      }
    )
    const { editor, wrapper } = canvas()
    const bar = wrapper.element.querySelector<HTMLElement>('.abele-canvas-chrome__tools')!
    Object.defineProperty(bar, 'clientWidth', { get: () => 260 })
    Object.defineProperty(bar, 'scrollWidth', {
      get() {
        const tools = bar.querySelectorAll('.abele-canvas-chrome__tool').length
        const extras = bar.querySelectorAll(
          '.abele-canvas-chrome__swatch,.abele-canvas-chrome__width'
        ).length
        return 12 + (tools + extras) * 32
      },
    })
    resized([], {} as ResizeObserver)
    await vi.waitFor(() => expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth))
    expect(bar.querySelector('[aria-label="More tools"]')).not.toBeNull()
    const pen = wrapper.element.querySelector<HTMLElement>('[aria-label="Pen (P)"]')
    expect(pen).not.toBeNull()
    pen!.click()
    expect(editor.controls.tool()).toBe('pen')
    await vi.waitFor(() => expect(bar.querySelector('.abele-canvas-chrome__pen')).not.toBeNull())
    await vi.waitFor(() => expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth))
    expect(bar.querySelector('[aria-label="Pen (P)"]')).not.toBeNull()
    expect(bar.classList.contains('abele-canvas-chrome__tools_one-row')).toBe(true)
  })

  it('dispatches stable editor commands from translated tools', () => {
    for (const language of ['ru', 'lv', 'es', 'de']) {
      initializeLocale(language)
      const { wrapper, editor } = canvas()
      const label = streamCUI('Pen (P)')
      const pen = [
        ...wrapper.element.ownerDocument.querySelectorAll<HTMLElement>(
          '.abele-canvas-chrome [aria-label]'
        ),
      ].find((el) => el.getAttribute('aria-label') === label)
      expect(pen, language).toBeDefined()
      pen!.click()
      expect(editor.controls.tool(), language).toBe('pen')
    }
  })

  it('a touch on a tool is not cancelled by the canvas under it, so it becomes a tap', () => {
    const { wrapper } = canvas()
    const pen = wrapper.element.ownerDocument.querySelector<HTMLElement>('[aria-label="Pen (P)"]')!
    expect(pen).not.toBeNull()
    const start = new TouchEvent('touchstart', { bubbles: true, cancelable: true })
    pen.dispatchEvent(start)
    expect(start.defaultPrevented).toBe(false)
  })
  it('a touch on the canvas itself is still cancelled, so nothing scrolls under a pen', () => {
    const { viewer } = canvas()
    const start = new TouchEvent('touchstart', { bubbles: true, cancelable: true })
    viewer.stage.dispatchEvent(start)
    expect(start.defaultPrevented).toBe(true)
  })
  it('the tapped tool is taken in hand', () => {
    const { wrapper, editor } = canvas()
    wrapper.element.ownerDocument.querySelector<HTMLElement>('[aria-label="Pen (P)"]')!.click()
    expect(editor.controls.tool()).toBe('pen')
  })
})

it('cancels the camera frame in the adopted canvas window without a selection', () => {
  const migration = trackMigration()
  const frame = document.createElement('iframe')
  document.body.append(frame)
  try {
    const { viewer } = canvas()
    const win = frame.contentWindow!
    const request = vi.spyOn(win, 'requestAnimationFrame').mockReturnValue(123)
    const cancel = vi.spyOn(win, 'cancelAnimationFrame')
    migration.move(viewer.el, win)
    cleanups.pop()!()
    expect(cancel).toHaveBeenCalledWith(123)
    request.mock.calls[0][0](0)
    expect(request).toHaveBeenCalledTimes(1)
  } finally {
    migration.restore()
    frame.remove()
  }
})

it('keeps canvas background saves on the window showing the editor', () => {
  const migration = trackMigration()
  const frame = document.createElement('iframe')
  document.body.append(frame)
  try {
    const { viewer } = canvas()
    const win = frame.contentWindow!
    const added = vi.spyOn(win, 'addEventListener')
    const removed = vi.spyOn(win, 'removeEventListener')
    migration.move(viewer.el, win)
    const blur = added.mock.calls.find(([name]) => name === 'blur')
    expect(blur).toBeDefined()
    migration.move(viewer.el, window)
    expect(removed).toHaveBeenCalledWith('blur', blur![1])
  } finally {
    cleanups.pop()!()
    migration.restore()
    frame.remove()
  }
})
