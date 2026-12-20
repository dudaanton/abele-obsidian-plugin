// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { ModuleKind, transpileModule } from 'typescript'
import { expect, it, vi } from 'vitest'

it('persists restored attachment settings before the next reload can begin', async () => {
  let program = ''
  const source = readFileSync(resolve(__dirname, '../e2e/attachmentRules.e2e.test.ts'), 'utf8')
  const js = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS },
  }).outputText
  let run!: Promise<void>
  new Function('require', 'exports', js)((name: string) => {
    if (name === 'vitest')
      return {
        afterAll: () => {},
        expect,
        describe: { skipIf: () => (_name: string, body: () => void) => body() },
        it: {
          each: () => (_name: string, body: (mobile: boolean) => Promise<void>) => {
            run = body(false)
          },
        },
      }
    return {
      targets: () => {},
      shotDir: () => '/sample/shots',
      isObsidianRunning: () => true,
      hasTestApi: () => true,
      reloadApp: async () => {},
      activeVaultName: () => 'sample-vault',
      vaultCli: () => ({
        evalRaw: () => {},
        evalAwait: (code: string) => {
          program = code
          throw Error('Captured sample probe')
        },
      }),
    }
  }, {})
  await expect(run).rejects.toThrow('Captured sample probe')
  let finish!: () => void
  const saveConfig = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  const config = { attachmentRules: [], version: { value: 0 } }
  const app = {
    setting: { close: () => {} },
    workspace: { getLayout: () => ({}), iterateAllLeaves: () => {}, changeLayout: async () => {} },
    vault: {
      getConfig: () => './',
      setConfig: () => {},
      saveConfig,
      getAbstractFileByPath: () => null,
      createFolder: async () => {
        throw Error('Sample setup failure')
      },
    },
  }
  let settled = false
  const pending = runInNewContext(program, {
    app,
    window: { __abeleTest: { AbeleConfig: { getInstance: () => config } } },
  }).then(() => {
    settled = true
  })
  await new Promise((resolve) => setImmediate(resolve))
  expect(saveConfig).toHaveBeenCalledOnce()
  expect(settled).toBe(false)
  finish()
  await pending
  expect(settled).toBe(true)
})
