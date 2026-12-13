import {
  rendererReloadError,
  isRendererReload,
  serializeRendererError,
  restoreRendererError,
} from '../e2e/helpers/rendererError'
import { expect, it, vi } from 'vitest'
import { evalRaw, evalRawIdempotent, vaultCli } from '../e2e/helpers/obsidianCli'

vi.mock('../e2e/helpers/target', () => ({ onPhone: () => false }))
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>()
  const methods = {
    ...real,
    spawnSync: (_executable: string, command: string[]) => {
      const source = command.find((arg) => arg.startsWith('code='))!.slice(5)
      return real.spawnSync(
        process.execPath,
        [
          '-e',
          `
        global.window = global;
        global.document = { title: 'Sample window', readyState: 'complete', visibilityState: 'visible', querySelectorAll: () => [] };
        global.addEventListener = global.removeEventListener = () => {};
        Promise.resolve(${source}).then(value => console.log('=> ' + value));
      `,
        ],
        { encoding: 'utf8' }
      )
    },
  }
  return { ...methods, default: methods }
})

const source = `(() => {
  const cause = new TypeError('sample root cause')
  cause.stack = 'TypeError: sample root cause\\n    at root (sample-renderer.js:2:3)'
  const error = new Error('sample failure', { cause })
  error.stack = 'Error: sample failure\\n    at operation (sample-renderer.js:5:6)'
  throw error
})()`

it.each([
  ['evalRaw', () => evalRaw(source)],
  ['idempotent eval', () => evalRawIdempotent(source)],
  ['vault evalRaw', () => vaultCli('sample-vault').evalRaw(source)],
  ['vault evalAwait', () => vaultCli('sample-vault').evalAwait(source)],
])('preserves renderer errors through the real emitted %s program and CLI frame', (_name, run) => {
  let failure: Error | undefined
  try {
    run()
  } catch (error) {
    failure = error as Error
  }
  expect(failure).toBeInstanceOf(Error)
  expect(failure!.message).toContain('sample failure')
  expect(failure!.message).toMatch(/eval.*vault=/)
  expect(failure!.stack).toContain('operation (sample-renderer.js:5:6)')
  expect(failure!.cause).toBeInstanceOf(Error)
  expect((failure!.cause as Error).message).toBe('sample root cause')
  expect((failure!.cause as Error).stack).toContain('root (sample-renderer.js:2:3)')
})

it('preserves the typed reload marker through renderer frames and diagnostic wrappers', () => {
  const original = new Error('diagnostic wrapper', {
    cause: rendererReloadError('replacement ready'),
  })
  const wire = JSON.parse(JSON.stringify(serializeRendererError(original)))
  const restored = restoreRendererError(wire, 'eval', 'sample-vault')
  expect(isRendererReload(new Error('sync failure', { cause: restored }))).toBe(true)
  expect(isRendererReload(new Error('page reloaded during eval'))).toBe(false)
  const circular = new Error('circular')
  circular.cause = circular
  expect(isRendererReload(circular)).toBe(false)
})
