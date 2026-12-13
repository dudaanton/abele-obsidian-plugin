import { expect, it } from 'vitest'
import { failureDiagnostics } from '../e2e/helpers/failureDiagnostics'
import { restoreRendererError, serializeRendererError } from '../e2e/helpers/rendererError'

it('retains the original assertion message when a captured Vitest stack has a placeholder heading', () => {
  const cause = new Error('sample root failure')
  const failure = Object.assign(new Error('sample assertion failed', { cause }), {
    stack: 'Error: STACK_TRACE_ERROR\n    at sample (sample.test.ts:2:3)',
  })
  failureDiagnostics(failure, 'sample operation', 'sample-vault')
  expect(failure.stack).not.toContain('STACK_TRACE_ERROR')
  expect(failure.stack).toContain('sample assertion failed')
  expect(failure.message).toContain('sample operation [vault=sample-vault]')
  expect(failure.cause).toBe(cause)
  expect(failure.stack).toContain('sample (sample.test.ts:2:3)')
})

it('keeps renderer evidence through Vitest assertion polling and the reporting boundary', async () => {
  const cause = new Error('sample nested cause')
  const rendererError = Object.assign(new Error('sample renderer rejection', { cause }), {
    stack: 'Error: sample renderer rejection\n    at renderer (sample.js:3:4)',
  })
  const original = restoreRendererError(
    serializeRendererError(rendererError),
    'eval',
    'sample-vault'
  )
  const failure = await expect
    .poll(
      () => {
        throw original
      },
      { timeout: 1, interval: 1 }
    )
    .toBe(true)
    .then(
      () => undefined,
      (error) => error
    )
  failureDiagnostics(failure, 'sample poll', 'sample-vault')
  expect(failure.message).toContain('sample renderer rejection')
  expect(failure.stack).not.toContain('STACK_TRACE_ERROR')
  expect(failure.message).toContain('renderer (sample.js:3:4)')
  expect(failure.cause.message).toBe(cause.message)
})
