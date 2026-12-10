import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { expect, it } from 'vitest'

it('reveals the requested note before polling the active-pane embed', async () => {
  const source = readFileSync('tests/e2e/syncExternalFiles.e2e.test.ts', 'utf8')
  const body = source.slice(
    source.indexOf('async function openNote('),
    source.indexOf("\nit('offloads")
  )
  const compiled = transformSync(body, { loader: 'ts' }).code
  let active = false
  const leaf = {
    setViewState: async () => {},
    view: {
      file: { path: 'sample.md' },
      getViewType: () => 'markdown',
      getMode: () => 'preview',
      containerEl: {
        closest: () => ({ classList: { contains: () => active } }),
        querySelectorAll: () => [],
      },
    },
  }
  const app = {
    workspace: {
      getLeaf: () => leaf,
      revealLeaf: async () => {
        active = true
      },
    },
  }
  const document = { querySelector: () => (active ? {} : null) }
  const driver = {
    long: async (_label: string, script: string) => {
      const poll = async (ready: () => unknown) => {
        if (!ready()) throw Error('note not active')
      }
      return new Function(
        'app',
        'document',
        'poll',
        `return (async () => { const closeSettings = async () => {}; ${script} })()`
      )(app, document, poll)
    },
  }
  const open = new Function('embed', 'editorEmbed', `${compiled}; return openNote`)(
    '.sample-reading',
    '.sample-editor'
  )
  await expect(open(driver, 'sample.md')).resolves.toBeUndefined()
  expect(active).toBe(true)
})
