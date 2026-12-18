import { describe, expect, it, vi } from 'vitest'
import { prepareMeasuredLayout } from '../e2e/helpers/freshLayout'

const rectangle = (width: number) => ({ width, height: 900, left: 0, right: width })

function fixture(width = 800) {
  const split = (size: number) => ({
    size,
    collapsed: false,
    collapse: vi.fn(function (this: { collapsed: boolean }) {
      this.collapsed = true
    }),
    expand: vi.fn(function (this: { collapsed: boolean }) {
      this.collapsed = false
    }),
    setSize: vi.fn(function (this: { size: number }, next: number) {
      this.size = next
    }),
  })
  const left = split(300),
    right = split(420)
  const leaf = { containerEl: { getBoundingClientRect: () => rectangle(width) } }
  const workspace = {
    leftSplit: left,
    rightSplit: right,
    activeLeaf: null as unknown,
    setActiveLeaf: vi.fn(function (this: { activeLeaf: unknown }, next: unknown) {
      this.activeLeaf = next
    }),
  }
  return { left, right, leaf, workspace }
}

describe('fresh measured layout', () => {
  it('closes phone drawers and waits through a workspace slide before accepting the pane', async () => {
    const f = fixture(390)
    let frame = 0
    const positions = [0, -330, -160, 0, 0, 0]
    f.leaf.containerEl.getBoundingClientRect = () => ({
      ...rectangle(390),
      left: positions[frame],
      right: positions[frame] + 390,
    })
    const pause = vi.fn(async () => {
      frame = Math.min(frame + 1, positions.length - 1)
    })
    const restore = await prepareMeasuredLayout(f.workspace, {
      mode: 'phone',
      leaf: f.leaf,
      observe: () => ({ mobile: true, width: 390, height: 844 }),
      pause,
    })
    expect(f.left.collapse).toHaveBeenCalledOnce()
    expect(f.right.collapse).toHaveBeenCalledOnce()
    expect(frame).toBe(5)
    await restore()
    expect(f.left.collapsed).toBe(false)
    expect(f.right.collapsed).toBe(false)
  })

  it('does not start a closing animation that hides a phone drawer after measurement', async () => {
    const f = fixture(390)
    let finishClose: (() => void) | undefined
    f.right.collapse.mockImplementation(() => {
      finishClose = () => {
        f.right.collapsed = true
      }
    })
    const restore = await prepareMeasuredLayout(f.workspace, {
      mode: 'phone',
      leaf: f.leaf,
      sidebar: 'right',
      minWidth: 300,
      observe: () => ({ mobile: true, width: 390, height: 844 }),
      pause: async () => {},
    })
    try {
      // The host can complete a prior close after the immediate expand/readiness check.
      finishClose?.()
      expect(f.right.collapsed).toBe(false)
    } finally {
      await restore()
    }
  })

  it('opens the drawer after focusing its leaf closes the mobile overlay', async () => {
    const f = fixture(390)
    f.workspace.setActiveLeaf.mockImplementation((leaf) => {
      f.workspace.activeLeaf = leaf
      f.right.collapsed = true
    })
    const restore = await prepareMeasuredLayout(f.workspace, {
      mode: 'phone',
      leaf: f.leaf,
      sidebar: 'right',
      minWidth: 300,
      observe: () => ({ mobile: true, width: 390, height: 844 }),
      pause: async () => {},
      attempts: 5,
    })
    expect(f.right.collapsed).toBe(false)
    await restore()
  })

  it('reopens after a pending source navigation closes the drawer while measuring', async () => {
    const f = fixture(390)
    let frame = 0
    const restore = await prepareMeasuredLayout(f.workspace, {
      mode: 'phone',
      leaf: f.leaf,
      sidebar: 'right',
      minWidth: 300,
      observe: () => ({ mobile: true, width: 390, height: 844 }),
      pause: async () => {
        if (++frame === 1) f.right.collapsed = true
      },
      attempts: 8,
    })
    expect(f.right.expand).toHaveBeenCalledTimes(2)
    expect(f.right.collapsed).toBe(false)
    expect(frame).toBeGreaterThanOrEqual(3)
    await restore()
  })

  it('waits for the drawer transition even while its current rectangle is stationary', async () => {
    const f = fixture(390)
    let frame = 0
    Object.assign(f.leaf.containerEl, {
      closest: () => ({ getAnimations: () => (frame < 5 ? [{ playState: 'running' }] : []) }),
    })
    const restore = await prepareMeasuredLayout(f.workspace, {
      mode: 'phone',
      leaf: f.leaf,
      sidebar: 'right',
      observe: () => ({ mobile: true, width: 390, height: 844 }),
      pause: async () => {
        frame++
      },
      attempts: 8,
    })
    expect(frame).toBeGreaterThanOrEqual(5)
    await restore()
  })

  it('restores a phone drawer whose workspace split has no size setter', async () => {
    const f = fixture(390)
    const mobileSplit = {
      collapsed: true,
      collapse: vi.fn(function (this: { collapsed: boolean }) {
        this.collapsed = true
      }),
      expand: vi.fn(function (this: { collapsed: boolean }) {
        this.collapsed = false
      }),
    }
    const workspace = { ...f.workspace, rightSplit: mobileSplit }
    const restore = await prepareMeasuredLayout(workspace, {
      mode: 'phone',
      leaf: f.leaf,
      sidebar: 'right',
      minWidth: 300,
      observe: () => ({ mobile: true, width: 390, height: 844 }),
      pause: async () => {},
    })
    expect(mobileSplit.collapsed).toBe(false)
    await restore()
    expect(mobileSplit.collapsed).toBe(true)
  })

  it('uses and restores pane flex basis when a split has no size setter', async () => {
    const f = fixture(1500)
    const values = new Map<string, string>([['flex', '1 1 auto']])
    const splitValues = new Map<string, string>([['flex', '0 0 420px']])
    const rightSplit = {
      collapsed: false,
      collapse: vi.fn(),
      expand: vi.fn(),
      containerEl: {
        style: {
          getPropertyValue: (name: string) => splitValues.get(name) ?? '',
          getPropertyPriority: () => '',
          setProperty: (name: string, value: string) => {
            splitValues.set(name, value)
          },
        },
      },
    }
    Object.assign(f.leaf.containerEl, {
      style: {
        getPropertyValue: (name: string) => values.get(name) ?? '',
        getPropertyPriority: () => '',
        setProperty: (name: string, value: string) => {
          values.set(name, value)
        },
      },
    })
    const restore = await prepareMeasuredLayout(
      { ...f.workspace, rightSplit },
      {
        mode: 'desktop',
        leaf: f.leaf,
        sidebar: 'right',
        width: 1500,
        observe: () => ({ mobile: false, width: 2000, height: 900 }),
        pause: async () => {},
      }
    )
    expect(values.get('flex')).toBe('0 0 1500px')
    expect(splitValues.get('flex')).toBe('0 0 1500px')
    await restore()
    expect(values.get('flex')).toBe('1 1 auto')
    expect(splitValues.get('flex')).toBe('0 0 420px')
  })
  it('fails with observed geometry when a sidebar refuses the requested width', async () => {
    const f = fixture(420)
    await expect(
      prepareMeasuredLayout(f.workspace, {
        mode: 'desktop',
        leaf: f.leaf,
        sidebar: 'right',
        width: 1500,
        tolerance: 50,
        observe: () => ({ mobile: false, width: 2000, height: 1100 }),
        pause: async () => {},
        attempts: 2,
      })
    ).rejects.toThrow(/420.*right.*1500/)
    expect(f.right.setSize).toHaveBeenCalledWith(1500)
    expect(f.right.setSize).toHaveBeenLastCalledWith(420)
  })

  it('recovers when setSize reports the requested size but the pane stays narrow', async () => {
    const f = fixture(420)
    const values = new Map<string, string>()
    const style = {
      getPropertyValue: (name: string) => values.get(name) ?? '',
      getPropertyPriority: () => '',
      setProperty: (name: string, value: string) => {
        values.set(name, value)
      },
    }
    Object.assign(f.leaf.containerEl, {
      style,
      getBoundingClientRect: () => rectangle(values.get('width') === '1500px' ? 1500 : 420),
    })
    Object.assign(f.right, { containerEl: { style } })
    const restore = await prepareMeasuredLayout(f.workspace, {
      mode: 'desktop',
      leaf: f.leaf,
      sidebar: 'right',
      width: 1500,
      observe: () => ({ mobile: false, width: 2000, height: 1100 }),
      pause: async () => {},
      attempts: 6,
    })
    expect(values.get('width')).toBe('1500px')
    await restore()
    expect(values.get('width')).toBe('')
  })

  it('restores sidebars and focus after a verified desktop measurement', async () => {
    const f = fixture()
    const prior = { containerEl: { getBoundingClientRect: () => rectangle(700) } }
    f.workspace.activeLeaf = prior
    const restore = await prepareMeasuredLayout(f.workspace, {
      mode: 'desktop',
      leaf: f.leaf,
      minWidth: 760,
      observe: () => ({ mobile: false, width: 1280, height: 900 }),
      pause: async () => {},
    })
    expect(f.left.collapse).toHaveBeenCalledOnce()
    expect(f.right.collapse).toHaveBeenCalledOnce()
    await restore()
    expect(f.left.expand).toHaveBeenCalledOnce()
    expect(f.right.expand).toHaveBeenCalledOnce()
    expect(f.workspace.activeLeaf).toBe(prior)
  })

  it('restores the measured pane style after setting an exact width', async () => {
    const f = fixture(760)
    const values = new Map<string, string>([['width', 'auto']])
    Object.assign(f.leaf.containerEl, {
      style: {
        getPropertyValue: (name: string) => values.get(name) ?? '',
        getPropertyPriority: () => '',
        setProperty: (name: string, value: string) => {
          values.set(name, value)
        },
      },
    })
    const restore = await prepareMeasuredLayout(f.workspace, {
      mode: 'desktop',
      leaf: f.leaf,
      width: 760,
      observe: () => ({ mobile: false, width: 1280, height: 900 }),
      pause: async () => {},
    })
    expect(values.get('width')).toBe('760px')
    await restore()
    expect(values.get('width')).toBe('auto')
  })

  it('rejects a desktop renderer when a phone layout is required', async () => {
    const f = fixture(390)
    await expect(
      prepareMeasuredLayout(f.workspace, {
        mode: 'phone',
        leaf: f.leaf,
        minWidth: 300,
        observe: () => ({ mobile: false, width: 390, height: 844 }),
        pause: async () => {},
        attempts: 1,
      })
    ).rejects.toThrow(/phone.*mobile.*false/)
  })

  it('rejects a phone pane that remains outside the screen', async () => {
    const f = fixture(390)
    f.leaf.containerEl.getBoundingClientRect = () => ({
      width: 390,
      height: 900,
      left: 390,
      right: 780,
    })
    await expect(
      prepareMeasuredLayout(f.workspace, {
        mode: 'phone',
        leaf: f.leaf,
        minWidth: 300,
        observe: () => ({ mobile: true, width: 390, height: 844 }),
        pause: async () => {},
        attempts: 1,
      })
    ).rejects.toThrow(/"left":390,"right":780/)
  })
})
