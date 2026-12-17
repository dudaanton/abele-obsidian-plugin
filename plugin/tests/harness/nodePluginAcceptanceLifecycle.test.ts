import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { transpileModule, ModuleKind } from 'typescript'
import { expect, it, vi } from 'vitest'
import { waitForWorktreeJob } from '@/node/worktreePresentation'

it('lets every worktree job reader observe the same terminal state', async () => {
  const source = readFileSync(resolve(__dirname, '../e2e/nodePluginAcceptance.e2e.test.ts'), 'utf8')
  const start = source.indexOf('      client.nodePath.createWorkspace=')
  const end = source.indexOf('      const menu=await nodePanel.menu()', start)
  expect(start).toBeGreaterThan(0)
  const fixture = new Function(`
    let finish;
    const client = { nodePath: {} };
    ${source.slice(start, end)}
    return { read: () => client.getJob(), finish: () => finish({state:'failed',error:'sample_creation_refused'}) };
  `)() as { read: () => Promise<{ state: string }>; finish: () => void }
  const results = Promise.all([
    waitForWorktreeJob(fixture.read, async () => {}),
    waitForWorktreeJob(fixture.read, async () => {}),
  ])
  fixture.finish()
  const completed = await Promise.race([
    results.then((jobs) => jobs.map((job) => job.state)),
    new Promise((resolve) => setTimeout(() => resolve('job reader stranded'), 50)),
  ])
  expect(completed).toEqual(['failed', 'failed'])
})

it('keeps emulation reload admission outside the acceptance body deadline', async () => {
  const cases: {
    phone: boolean
    body: () => Promise<void>
    prepare?: () => Promise<void>
    restore?: () => Promise<void>
  }[] = []
  let phone = false
  let prepare: (() => Promise<void>) | undefined
  let restore: (() => Promise<void>) | undefined
  const reload = vi.fn(async () => {})
  const register = (_name: string, body: (phone: boolean) => Promise<void>) => {
    const layout = phone
    cases.push({ phone: layout, body: () => body(layout), prepare, restore })
  }
  const each = (values: boolean[]) => (name: string, body: (phone: boolean) => void) => {
    for (phone of values) body(phone)
  }
  const source = readFileSync(resolve(__dirname, '../e2e/nodePluginAcceptance.e2e.test.ts'), 'utf8')
  const js = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS },
  }).outputText
  new Function('require', 'exports', js)((name: string) => {
    if (name === 'vitest')
      return {
        expect,
        it: Object.assign(register, {
          each: (values: boolean[]) => (name: string, body: (phone: boolean) => Promise<void>) => {
            for (phone of values) register(name, body)
          },
        }),
        describe: { each },
        beforeAll: (fn: () => Promise<void>) => {
          prepare = fn
        },
        afterAll: (fn: () => Promise<void>) => {
          restore = fn
        },
      }
    return {
      targets: () => {},
      shotDir: () => '/sample/shots',
      evalLong: async () => JSON.stringify({ cleared: true, finished: true }),
      evalJson: () => [1200, 800],
      evalRaw: () => {},
      enterPhone: reload,
      reloadApp: reload,
      withEmulatedPhone: async (probe: () => Promise<void>) => {
        await reload()
        return probe()
      },
    }
  }, {})
  const mobile = cases.find((test) => test.phone)!
  await mobile.body()
  expect(reload).not.toHaveBeenCalled()
  expect(mobile.prepare).toBeTypeOf('function')
  expect(mobile.restore).toBeTypeOf('function')
  await mobile.prepare!()
  await mobile.restore!()
  expect(reload).toHaveBeenCalledTimes(2)
})
