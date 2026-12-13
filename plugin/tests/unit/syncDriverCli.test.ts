// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const transport = vi.hoisted(() => ({ spawnSync: vi.fn(), execFileSync: vi.fn() }))
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  ...transport,
}))
import { vaultCli } from '../e2e/helpers/obsidianCli'
import { SyncDriver } from '../e2e/helpers/syncDriver'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it.each(['reload', 'unobserved reload', 'product error', 'lost reply'] as const)(
  'sends a mutation once through the current CLI path after %s',
  async (outcome) => {
    const directory = mkdtempSync(join(tmpdir(), 'sync-driver-cli-'))
    vi.stubEnv('ABELE_SCENARIO_EVIDENCE', directory)
    let mutations = 0
    let diagnosticReads = 0
    transport.spawnSync.mockImplementation((_executable, args: string[]) => {
      const code = args.find((arg) => arg.startsWith('code=')) ?? ''
      const nonce = code.match(/__abeleReply: "([a-f0-9]+)"/)?.[1]
      expect(nonce).toBeTruthy()
      if (code.includes('performMutation()')) {
        mutations++
        if (outcome === 'lost reply')
          return { pid: 0, status: 124, stdout: '', stderr: '', signal: null }
        return {
          pid: 0,
          status: 0,
          stdout:
            '=> ' +
            JSON.stringify({
              __abeleReply: nonce,
              __abeleError:
                outcome === 'product error'
                  ? 'Delete refused by server'
                  : {
                      name: 'Error',
                      code: 'RENDERER_RELOADED',
                      message: 'page reloaded during eval: replacement page is ready',
                    },
            }),
          stderr: '',
        }
      }
      diagnosticReads++
      return {
        pid: 0,
        status: 0,
        stdout: '=> ' + JSON.stringify({ __abeleReply: nonce, hasValue: true, value: {} }),
        stderr: '',
      }
    })
    transport.execFileSync.mockReturnValue('=> {"readyState":"complete"}')
    const observe = vi.fn(async () => {
      if (outcome === 'unobserved reload') throw new Error('Server still has the file')
      return 'saved'
    })
    try {
      const driver = new SyncDriver(() => vaultCli('sample-vault'))
      const result = driver.runObserved('performMutation()', observe)
      if (outcome === 'reload') await expect(result).resolves.toBe('saved')
      else
        await expect(result).rejects.toThrow(
          outcome === 'unobserved reload'
            ? 'Server still has the file'
            : outcome === 'product error'
              ? 'Delete refused by server'
              : 'gave no answer'
        )
      expect(mutations).toBe(1)
      expect(diagnosticReads).toBeGreaterThan(0)
      expect(observe).toHaveBeenCalledTimes(outcome.includes('reload') ? 1 : 0)
      if (outcome === 'lost reply') expect(transport.execFileSync).toHaveBeenCalledOnce()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }
)
