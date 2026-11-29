import { expect, it, vi } from 'vitest'
import { resetPhoneBatchSyncState } from '../e2e/helpers/phoneBatchReset'

it('requires an independently identified leased vault before the batch wipe', async () => {
  const run = vi.fn()
  await expect(resetPhoneBatchSyncState('sample-vault', '', 'sample-lock', run)).rejects.toThrow(
    'appId'
  )
  await expect(resetPhoneBatchSyncState('sample-vault', 'sample-app', '', run)).rejects.toThrow(
    'lease'
  )
  expect(run).not.toHaveBeenCalled()
})

it('runs the guarded phone-pool wipe before files and checks its private-root result', async () => {
  const run = vi.fn(async () => JSON.stringify({ paths: ['.abele-sync'] }))
  await resetPhoneBatchSyncState('sample-vault', 'sample-app', 'sample-lock', run)
  expect(run).toHaveBeenCalledOnce()
  expect(run.mock.calls[0][0]).toContain('wipePhonePool')
  expect(run.mock.calls[0][0]).toContain('sample-app')
  await expect(
    resetPhoneBatchSyncState('sample-vault', 'sample-app', 'sample-lock', async () =>
      JSON.stringify({ paths: [] })
    )
  ).rejects.toThrow('private root')
})
