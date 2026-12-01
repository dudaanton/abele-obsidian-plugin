import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setBackgroundThrottling } from '../e2e/helpers/obsidianCli'

const exec = vi.hoisted(() => vi.fn())
const diagnostics = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async () => {
  const { framedSpawn } = await import('../helpers/cliProtocolMock')
  // Throttling actions use the framed proxy. The separate read after a lost reply
  // must neither consume an action's fake response nor count as another setter.
  const methods = { execFileSync: diagnostics, spawnSync: framedSpawn(exec) }
  return { ...methods, default: methods }
})
vi.mock('../e2e/helpers/target', () => ({ onPhone: () => false }))
beforeEach(() => {
  exec.mockReset()
  diagnostics.mockReset().mockReturnValue('=> {"window":"Sample window","readyState":"complete"}')
})
afterEach(() => {
  exec.mockReset()
  diagnostics.mockReset()
})

it('retries a lost reply when setting background throttling after a reload', () => {
  exec
    .mockImplementationOnce(() => {
      throw { code: 'ETIMEDOUT', signal: 'SIGKILL' }
    })
    .mockReturnValue('=> ok')
  expect(() => setBackgroundThrottling(false)).not.toThrow()
  expect(exec).toHaveBeenCalledTimes(2)
  expect(diagnostics).toHaveBeenCalledOnce()
  const diagnostic = diagnostics.mock.calls[0]
  expect(diagnostic[1]).toContain('eval')
  expect(diagnostic[1].join(' ')).not.toContain('setBackgroundThrottling')
  expect(diagnostic[2]).toMatchObject({ timeout: 1_500, killSignal: 'SIGKILL' })
  const [first, retry] = exec.mock.calls
  expect(first[1]).toEqual(retry[1])
  expect(first[2].timeout + retry[2].timeout).toBeLessThan(45_000)
  expect(first[2].timeout + retry[2].timeout + diagnostic[2].timeout).toBeLessThan(45_000)
})

it('does not retry an actual command error', () => {
  exec.mockImplementation(() => {
    throw new Error('remote unavailable')
  })
  expect(() => setBackgroundThrottling(false)).toThrow('remote unavailable')
  expect(exec).toHaveBeenCalledOnce()
  expect(diagnostics).not.toHaveBeenCalled()
})

it('still fails if the retried throttling calls also get no reply', () => {
  exec.mockImplementation(() => {
    throw { code: 'ETIMEDOUT', signal: 'SIGKILL' }
  })
  diagnostics.mockImplementation(() => {
    throw { code: 'ETIMEDOUT', signal: 'SIGKILL' }
  })
  expect(() => setBackgroundThrottling(false)).toThrow(/gave no answer.*3 attempts/)
  expect(exec).toHaveBeenCalledTimes(3)
  expect(diagnostics).toHaveBeenCalledTimes(3)
  const calls = [...exec.mock.calls, ...diagnostics.mock.calls]
  expect(calls.reduce((total, call) => total + call[2].timeout, 0)).toBeLessThan(60_000)
})
