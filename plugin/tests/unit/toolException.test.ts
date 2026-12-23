import { afterEach, expect, it, vi } from 'vitest'
import { failedToolResult } from '@/ai/client/AgentLoop'

afterEach(() => {
  vi.restoreAllMocks()
})

it('logs exception frames without putting them into the tool result', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const error = new RangeError('sample failure\n    at private sample text')
  expect(failedToolResult(error).content).toEqual([{ type: 'text', text: error.message }])
  expect(log.mock.calls.flat().join(' ')).not.toContain('private sample text')
  expect(log.mock.calls.flat().join(' ')).toContain('toolException.test.ts')
})

it('still returns the failure when an exception has an unreadable stack', () => {
  const error = new Error('sample failure')
  Object.defineProperty(error, 'stack', {
    get() {
      throw new Error('no frames')
    },
  })
  expect(failedToolResult(error).content).toEqual([{ type: 'text', text: error.message }])
})
