// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

const processCalls = vi.hoisted(() => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }))
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFileSync: processCalls.execFileSync,
  spawnSync: processCalls.spawnSync,
}))

afterEach(() => {
  delete process.env.ABELE_E2E_EXPLICIT
  vi.resetModules()
  vi.clearAllMocks()
})

describe('explicit e2e startup', () => {
  it('waits for a delayed app instead of skipping its tests at collection', async () => {
    process.env.ABELE_E2E_EXPLICIT = '1'
    processCalls.execFileSync
      .mockImplementationOnce(() => {
        throw new Error('app is starting')
      })
      .mockReturnValue('name\tsample-vault')
    const { isObsidianRunning } = await import('../e2e/helpers/obsidianCli')
    expect(isObsidianRunning()).toBe(true)
    expect(processCalls.execFileSync).toHaveBeenCalledTimes(2)
  })

  it('fails loudly when an explicit target never starts', async () => {
    process.env.ABELE_E2E_EXPLICIT = '1'
    processCalls.execFileSync.mockImplementation(() => {
      throw new Error('app is unavailable')
    })
    const { isObsidianRunning } = await import('../e2e/helpers/obsidianCli')
    expect(() => isObsidianRunning()).toThrow('app is unavailable')
  }, 25_000)

  it('waits for a delayed test API instead of skipping its tests', async () => {
    process.env.ABELE_E2E_EXPLICIT = '1'
    let checks = 0
    processCalls.spawnSync.mockImplementation((_executable, args: string[]) => {
      const code = args.find((arg) => arg.startsWith('code=')) ?? ''
      const nonce = code.match(/__abeleReply: "([a-f0-9]+)"/)?.[1]
      return {
        pid: 0,
        status: 0,
        stdout: `=> ${JSON.stringify({ __abeleReply: nonce, hasValue: true, value: ++checks > 1 ? 'true' : 'false' })}`,
        stderr: '',
      }
    })
    const { hasTestApi } = await import('../e2e/helpers/obsidianCli')
    expect(hasTestApi()).toBe(true)
    expect(checks).toBe(2)
  })
})
