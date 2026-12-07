// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { waitForLiveWindow } from '../e2e/helpers/obsidianCli'

describe('window selection while the renderer reloads', () => {
  it('captures the document owner instead of a surviving desktop Settings window', async () => {
    const current = { isDestroyed: () => false, getTitle: () => 'Sample note - Obsidian' }
    const desktopSettings = {
      isDestroyed: () => false,
      getTitle: () => 'Settings - sample-vault - Obsidian',
    }
    await expect(
      waitForLiveWindow(
        () => [desktopSettings, current],
        'sample-vault',
        0,
        async () => {},
        () => current
      )
    ).resolves.toBe(current)
  })

  it('waits past a destroyed window and selects the live window for the requested vault', async () => {
    const stale = {
      isDestroyed: () => true,
      getTitle: () => {
        throw Error('Object has been destroyed')
      },
    }
    const other = { isDestroyed: () => false, getTitle: () => 'Settings - other-vault - Obsidian' }
    const wanted = {
      isDestroyed: () => false,
      getTitle: () => 'Settings - sample-vault - Obsidian',
    }
    let attempts = 0
    const windows = vi.fn(() => (++attempts < 2 ? [stale, other] : [stale, other, wanted]))
    await expect(waitForLiveWindow(windows, 'sample-vault', 100, async () => {})).resolves.toBe(
      wanted
    )
    expect(windows).toHaveBeenCalledTimes(2)
  })

  it('still finds the popout when the known owner has been destroyed', async () => {
    const current = { isDestroyed: () => true, getTitle: () => '' }
    const popout = {
      isDestroyed: () => false,
      getTitle: () => 'Settings - sample-vault - Obsidian',
    }
    await expect(
      waitForLiveWindow(
        () => [popout],
        'sample-vault',
        0,
        undefined,
        () => current
      )
    ).resolves.toBe(popout)
  })

  it('fails with a clear bounded error when no matching live window appears', async () => {
    const windows = () => [
      {
        isDestroyed: () => true,
        getTitle: () => {
          throw Error('Object has been destroyed')
        },
      },
    ]
    await expect(waitForLiveWindow(windows, 'sample-vault', 0)).rejects.toThrow(
      'No live Settings window for sample-vault appeared within 0 ms'
    )
  })

  it('does not capture a similarly named vault window', async () => {
    const other = {
      isDestroyed: () => false,
      getTitle: () => 'Settings - other-sample-vault - Obsidian',
    }
    await expect(waitForLiveWindow(() => [other], 'sample-vault', 0)).rejects.toThrow(
      'No live Settings window for sample-vault appeared within 0 ms'
    )
  })

  it('remains self-contained when emitted into a browser script', async () => {
    const select = new Function(
      `return (${waitForLiveWindow.toString()})`
    )() as typeof waitForLiveWindow
    const wanted = {
      isDestroyed: () => false,
      getTitle: () => 'Settings - sample-vault - Obsidian',
    }
    await expect(select(() => [wanted], 'sample-vault', 0)).resolves.toBe(wanted)
  })

  it('uses the live current window when Settings is a dialog', async () => {
    const current = { isDestroyed: () => false, getTitle: () => 'Sample note - Obsidian' }
    await expect(
      waitForLiveWindow(
        () => [],
        'sample-vault',
        0,
        async () => {},
        () => current
      )
    ).resolves.toBe(current)
  })
})
