import { describe, expect, it, vi } from 'vitest'
import { StlSurface, pendingStlSurfaces } from '@/stl/register'

describe('STL embed lifetime', () => {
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
})
