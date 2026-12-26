import { describe, expect, it, vi } from 'vitest'
import { TFile } from 'obsidian'
import {
  StlEmbed,
  StlSurface,
  pendingStlSurfaces,
  registerStl,
  stlEmbedProcessor,
} from '@/stl/register'
import { createStlViewer } from '@/stl/viewer'
import { printReady } from '@/markdown/printReady'

vi.mock('@/stl/viewer', () => ({ createStlViewer: vi.fn() }))

it.each(['live', 'ambiguous', 'fitted', 'missing'])(
  'prints the %s model snapshot and keeps the file link',
  async (mode) => {
    const root = document.body.appendChild(document.createElement('div'))
    root.className = 'print'
    const embed = root.appendChild(document.createElement('span'))
    embed.className = 'internal-embed'
    embed.setAttribute('src', 'sample-model.stl')
    const file = Object.assign(Object.create(TFile.prototype), {
      name: 'sample-model.stl',
      path: 'sample-model.stl',
      extension: 'stl',
    })
    const reading = document.body.createDiv()
    const original = reading.createSpan('abele-stl-embed-source')
    original.setAttribute('src', 'sample-model.stl')
    const app = {
      workspace: {
        getActiveViewOfType: () => ({ file: { path: 'sample-note.md' }, containerEl: reading }),
      },
      metadataCache: { getFirstLinkpathDest: () => file },
      vault: { getName: () => 'Sample vault' },
    }
    const dispose = vi.fn()
    const liveDispose = vi.fn()
    const livePicture = 'data:image/png;base64,bGl2ZQ=='
    const surface = new StlSurface(app as never, file, original.createDiv(), async () => ({
      dispose: liveDispose,
      snapshot: () => livePicture,
    }))
    if (mode === 'ambiguous') reading.append(original.cloneNode())
    if (mode === 'live' || mode === 'ambiguous') {
      surface.show(true)
      await Promise.resolve()
    }
    const create = vi.mocked(createStlViewer)
    create.mockClear()
    create.mockResolvedValue({
      dispose,
      snapshot: () => (mode === 'missing' ? undefined : 'data:image/png;base64,c2FtcGxl'),
    } as Awaited<ReturnType<typeof createStlViewer>>)
    let unload: (() => void) | undefined
    const context = {
      sourcePath: 'sample-note.md',
      addChild: (child: StlEmbed) => {
        child.onload()
        unload = () => child.onunload()
      },
    }
    try {
      stlEmbedProcessor(app as never)(root, context as never)
      await printReady(root)
      expect(embed.querySelector('a')?.textContent).toBe('sample-model.stl')
      expect(Boolean(embed.querySelector('img'))).toBe(mode !== 'missing')
      expect(embed.querySelector('canvas, button')).toBeNull()
      if (mode === 'live') {
        expect(embed.querySelector('img')?.src).toBe(livePicture)
        expect(create).not.toHaveBeenCalled()
        expect(liveDispose).not.toHaveBeenCalled()
      } else expect(dispose).toHaveBeenCalledOnce()
    } finally {
      unload?.()
      surface.dispose()
      reading.remove()
      root.remove()
    }
  }
)

describe('STL embed lifetime', () => {
  it.each([{ metaKey: true }, { ctrlKey: true }, { button: 1 }])(
    'allows deliberate opening through the canvas: %j',
    (input) => {
      const start = vi.spyOn(StlSurface.prototype, 'start').mockImplementation(() => {})
      const embed = document.createElement('span')
      const open = vi.fn()
      const type = input.button === 1 ? 'auxclick' : 'click'
      embed.addEventListener(type, open)
      const child = new StlEmbed({} as never, embed, {} as never)
      try {
        child.onload()
        const canvas = document.createElement('canvas')
        embed.querySelector('.abele-stl-stage')!.append(canvas)
        const gesture = (distance: number) => {
          canvas.dispatchEvent(
            new PointerEvent('pointerdown', {
              bubbles: true,
              pointerId: 1,
              clientX: 10,
              clientY: 10,
              ...input,
            })
          )
          canvas.dispatchEvent(
            new PointerEvent('pointermove', {
              bubbles: true,
              pointerId: 1,
              clientX: 10 + distance,
              clientY: 10,
              ...input,
            })
          )
          canvas.dispatchEvent(
            new PointerEvent('pointerup', {
              bubbles: true,
              pointerId: 1,
              clientX: 10 + distance,
              clientY: 10,
              ...input,
            })
          )
          const click = new MouseEvent(type, { bubbles: true, cancelable: true, ...input })
          canvas.dispatchEvent(click)
          return click
        }
        expect(gesture(30).defaultPrevented).toBe(true)
        expect(open).not.toHaveBeenCalled()
        expect(gesture(2).defaultPrevented).toBe(false)
        expect(open).toHaveBeenCalledOnce()
      } finally {
        child.onunload()
        start.mockRestore()
      }
    }
  )
  it.each(['mouse', 'touch'])('contains %s gestures without blocking the viewer', (pointerType) => {
    const start = vi.spyOn(StlSurface.prototype, 'start').mockImplementation(() => {})
    const embed = document.createElement('span')
    const open = vi.fn()
    const edit = vi.fn()
    embed.addEventListener('click', open)
    embed.addEventListener('mousedown', edit)
    const child = new StlEmbed({} as never, embed, {} as never)
    try {
      child.onload()
      const canvas = document.createElement('canvas')
      embed.querySelector('.abele-stl-stage')!.append(canvas)
      const rotate = vi.fn()
      canvas.addEventListener('pointermove', rotate)
      for (const type of ['pointerdown', 'pointermove', 'pointerup'])
        canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType }))
      canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      expect(rotate).toHaveBeenCalledOnce()
      expect(edit).not.toHaveBeenCalled()
      expect(open).not.toHaveBeenCalled()
      canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
      expect(open).toHaveBeenCalledOnce()
    } finally {
      child.onunload()
      start.mockRestore()
    }
  })
  it('creates only on view and disposes when scrolled away or closed', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const dispose = vi.fn()
    const create = vi.fn(async () => ({ dispose }))
    const surface = new StlSurface({} as never, {} as never, host, create as never)
    surface.show(false)
    expect(create).not.toHaveBeenCalled()
    surface.show(true)
    await Promise.resolve()
    expect(create).toHaveBeenCalledTimes(1)
    surface.show(false)
    expect(dispose).toHaveBeenCalledTimes(1)
    surface.show(true)
    await Promise.resolve()
    surface.dispose()
    expect(dispose).toHaveBeenCalledTimes(2)
    host.remove()
  })
  it('limits visible WebGL contexts and starts a waiting embed when one closes', async () => {
    const create = vi.fn(async () => ({ dispose: vi.fn() }))
    const surfaces = Array.from({ length: 9 }, () => {
      const host = document.createElement('div')
      document.body.append(host)
      return new StlSurface({} as never, {} as never, host, create as never)
    })
    try {
      surfaces.forEach((surface) => surface.show(true))
      await Promise.resolve()
      expect(create).toHaveBeenCalledTimes(8)
      surfaces[0].dispose()
      await Promise.resolve()
      expect(create).toHaveBeenCalledTimes(9)
    } finally {
      surfaces.forEach((surface) => {
        surface.dispose()
        surface.host.remove()
      })
    }
  })
  it('shows a load failure and frees its context slot', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const surface = new StlSurface(
      {} as never,
      {} as never,
      host,
      vi.fn(async () => {
        throw new Error('broken model')
      }) as never
    )
    surface.show(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(surface.status.textContent).toContain('broken model')
    surface.dispose()
    host.remove()
  })
  it('removes hidden queued embeds and does not queue duplicates', async () => {
    const create = vi.fn(async () => ({ dispose: vi.fn() }))
    const surfaces = Array.from({ length: 9 }, () => {
      const host = document.createElement('div')
      return new StlSurface({} as never, {} as never, host, create as never)
    })
    try {
      surfaces.forEach((surface) => surface.show(true))
      expect(pendingStlSurfaces()).toBe(1)
      surfaces[8].show(false)
      expect(pendingStlSurfaces()).toBe(0)
      surfaces[8].show(true)
      expect(pendingStlSurfaces()).toBe(1)
      surfaces[8].dispose()
      expect(pendingStlSurfaces()).toBe(0)
    } finally {
      surfaces.forEach((surface) => surface.dispose())
    }
  })
  it('uses the numeric alias as width and removes the host fallback text', () => {
    const start = vi.spyOn(StlSurface.prototype, 'start').mockImplementation(() => {})
    const embed = document.createElement('span')
    embed.setAttribute('src', 'sample-build.3mf')
    embed.setAttribute('alt', '300')
    embed.append('300')
    const child = new StlEmbed({} as never, embed, {} as never)
    try {
      child.onload()
      expect(embed.textContent).toBe('')
      expect(embed.querySelector<HTMLElement>('.abele-stl-embed')?.style.width).toBe('300px')
    } finally {
      child.onunload()
      start.mockRestore()
    }
  })
  it('defers markdown processors and editor scanning until after startup', () => {
    vi.useFakeTimers()
    const registerMarkdownPostProcessor = vi.fn()
    const registerEditorExtension = vi.fn()
    const registerExtensions = vi.fn()
    const plugin = {
      app: {},
      registerView: vi.fn(),
      registerExtensions,
      registerMarkdownPostProcessor,
      registerEditorExtension,
      register: vi.fn(),
    }
    try {
      registerStl(plugin as never)
      expect(registerExtensions).not.toHaveBeenCalled()
      expect(registerMarkdownPostProcessor).not.toHaveBeenCalled()
      expect(registerEditorExtension).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1000)
      expect(registerExtensions).toHaveBeenCalledOnce()
      expect(registerMarkdownPostProcessor).toHaveBeenCalledOnce()
      expect(registerEditorExtension).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
  it('registers the view type before a saved model tab is restored', () => {
    vi.useFakeTimers()
    const registerView = vi.fn()
    const plugin = {
      app: {},
      registerView,
      registerExtensions: vi.fn(),
      registerMarkdownPostProcessor: vi.fn(),
      registerEditorExtension: vi.fn(),
      register: vi.fn(),
    }
    try {
      registerStl(plugin as never)
      expect(registerView).toHaveBeenCalledOnce()
      expect(registerView.mock.calls[0][0]).toBe('abele-stl')
      expect(plugin.registerExtensions).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
  it('does not install deferred integrations in an incomplete host', () => {
    vi.useFakeTimers()
    const plugin = {
      app: {},
      registerView: vi.fn(),
      registerExtensions: vi.fn(),
      registerEditorExtension: vi.fn(),
      register: vi.fn(),
    }
    try {
      registerStl(plugin as never)
      expect(() => vi.advanceTimersByTime(1000)).not.toThrow()
      expect(plugin.registerExtensions).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
  it('cancels deferred integrations on unload', () => {
    vi.useFakeTimers()
    const plugin = {
      app: {},
      registerView: vi.fn(),
      registerExtensions: vi.fn(),
      registerMarkdownPostProcessor: vi.fn(),
      registerEditorExtension: vi.fn(),
      register: vi.fn(),
    }
    try {
      registerStl(plugin as never)
      plugin.register.mock.calls[0][0]()
      vi.advanceTimersByTime(1000)
      expect(plugin.registerExtensions).not.toHaveBeenCalled()
      expect(plugin.registerMarkdownPostProcessor).not.toHaveBeenCalled()
      expect(plugin.registerEditorExtension).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
