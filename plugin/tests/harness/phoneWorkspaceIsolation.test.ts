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
    let main = { id: 'original' }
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
      changeLayout: async (layout: { main: typeof main }) => {
        main = layout.main
      },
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
        main = { id: 'temporary' }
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
  }
)
