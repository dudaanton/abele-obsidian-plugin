// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { TokenSyncLive } from '../e2e/helpers/tokenSyncLive'

it('keeps both reset causes visible when a reporter only serializes the aggregate message', async () => {
  const first = new Error(
    'Pool reset failed at recovering orphan private artifacts: sample recovery refused'
  )
  const fallback = new Error(
    'Pool reset failed at recovering orphan private artifacts: sample ownership changed'
  )
  const device = {
    resetTokenState: vi.fn().mockRejectedValue(first),
    forceResetTokenState: vi.fn().mockRejectedValue(fallback),
    assertTokenStateReset: vi.fn(),
  }
  const reset = Reflect.get(TokenSyncLive.prototype, 'resetDevice') as (
    device: unknown
  ) => Promise<void>
  const error = await reset.call({}, device).catch((error: unknown) => error)
  expect(error).toBeInstanceOf(AggregateError)
  expect((error as AggregateError).errors).toEqual([first, fallback])
  // Batch JSON and ordinary test reporters omit AggregateError.errors.
  expect((error as Error).message).toContain(first.message)
  expect((error as Error).message).toContain(fallback.message)
  expect(device.assertTokenStateReset).not.toHaveBeenCalled()
})
