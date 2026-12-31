import { phoneWorkspaceBoundary } from '../e2e/helpers/phoneFixtureWorkspace'
import { vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = (file: string) => readFileSync('tests/e2e/' + file + '.ts', 'utf8')

it('restores phone workspace state in the shared file teardown', () => {
  const script = source('helpers/liveWindow')
  expect(script).toContain('phoneWorkspaceBoundary')
  expect(script.slice(script.indexOf('afterAll(async'))).toContain('restorePhoneWorkspace()')
})

it.each([false, true])(
  'restores a drawer, its document and the main tab after failure=%s',
  async (fail) => {
    let focused = 'main'
    const layout = (id: string, type = 'markdown', file = 'Sample.md') => ({
      type: 'tabs',
      children: [
        {
          id,
          type: 'leaf',
          state: { type, state: { file, scroll: 0 }, title: 'Sample', icon: 'note' },
        },
      ],
    })
    let main = layout('original')
    const doc = (role: string) => ({
      hasFocus: () => focused === role,
      defaultView: {
        focus: () => {
          focused = role
        },
      },
      querySelectorAll: (): HTMLElement[] => [],
    })
    const primary = doc('main'),
      drawer = doc('right')
    const rootSplit = {}
    const original = { id: 'original', parent: {}, getRoot: () => rootSplit }
    const sidebar = { id: 'sidebar', parent: {}, getRoot: () => ws.rightSplit }
    const changeLayout = vi.fn(async (value: { main: typeof main }) => {
      main = value.main
    })
    const ws = {
      rootSplit,
      activeLeaf: original,
      leftSplit: { collapsed: true, containerEl: { ownerDocument: primary } },
      rightSplit: {
        collapsed: true,
        containerEl: { ownerDocument: drawer },
        collapse() {
          this.collapsed = true
        },
      },
      iterateAllLeaves: (visit: (leaf: unknown) => void) => [original, sidebar].forEach(visit),
      getMostRecentLeaf: () => original,
      getLayout: () => ({ main }),
      changeLayout,
      setActiveLeaf: vi.fn((leaf: typeof original) => {
        ws.activeLeaf = leaf
      }),
    }
    const session = {
      app: { workspace: ws },
      document: primary,
      setTimeout,
      __e2eHost: { surfaces: { pages: () => [drawer, primary], hideMenus: async () => {} } },
    } as unknown as Window
    const saved = await phoneWorkspaceBoundary(session)
    const fixture = async () => {
      try {
        ws.activeLeaf = sidebar
        ws.rightSplit.collapsed = false
        main = layout('temporary', 'canvas')
        focused = 'right'
        if (fail) throw Error('sample fixture failure')
      } finally {
        await phoneWorkspaceBoundary(session, saved)
      }
    }
    if (fail) await expect(fixture()).rejects.toThrow('sample fixture failure')
    else await fixture()
    expect(await phoneWorkspaceBoundary(session)).toEqual(saved)
    expect(ws.setActiveLeaf).toHaveBeenCalledExactlyOnceWith(original, { focus: false })
    changeLayout.mockClear()
    focused = 'none'
    primary.defaultView.focus = () => {}
    const reloaded = doc('main')
    Object.assign(session, { document: reloaded, activeDocument: reloaded })
    Object.assign(session, {
      __e2eHost: { surfaces: { pages: () => [drawer, reloaded], hideMenus: async () => {} } },
    })
    original.id = 'reloaded'
    main = layout('reloaded')
    Object.assign(main.children[0], { deferred: true })
    Object.assign(main.children[0].state, { title: 'New title', icon: 'new-icon' })
    Object.assign(main.children[0].state.state, { scroll: 21, cursor: { line: 4 } })
    await phoneWorkspaceBoundary(session, { ...saved, activeDocument: 'main' })
    expect(changeLayout).not.toHaveBeenCalled()

    Object.assign(session.app, { vault: { getFileByPath: () => null } })
    main = layout('reloaded', 'empty', '')
    await phoneWorkspaceBoundary(session, { ...saved, activeDocument: 'main' })
    expect(changeLayout).not.toHaveBeenCalled()

    Object.assign(session, { setTimeout: (callback: () => void) => callback() })
    changeLayout.mockImplementation(async () => {})
    focused = 'main'
    await expect(phoneWorkspaceBoundary(session, { ...saved, focus: null })).resolves.toMatchObject(
      {
        focus: 'main',
      }
    )
    focused = 'none'
    await expect(
      phoneWorkspaceBoundary(session, { ...saved, activeDocument: 'right' })
    ).resolves.toMatchObject({ activeDocument: 'main' })

    focused = 'right'
    reloaded.defaultView.focus = () => {}
    await expect(phoneWorkspaceBoundary(session, saved)).rejects.toThrow(
      /"focus":"right".*"differs":false/
    )
    focused = 'none'
    main = layout('reloaded', 'canvas', 'Private.canvas')
    const error = await phoneWorkspaceBoundary(session, saved).catch(String)
    expect(error).toContain('"differs":true')
    expect(error).toContain('"type":"canvas"')
    expect(error).not.toContain('Private.canvas')
  }
)
