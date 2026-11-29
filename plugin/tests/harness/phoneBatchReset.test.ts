import { expect, it, vi } from 'vitest'
import { resetPhoneBatchSyncState } from '../e2e/helpers/phoneBatchReset'

it('requires a lease and refuses a loaded vault other than the phone pool', async () => {
  const run = vi.fn()
  await expect(resetPhoneBatchSyncState('sample-vault', '', run)).rejects.toThrow('lease')
  expect(run).not.toHaveBeenCalled()
  const wrong = vi.fn(async () =>
    JSON.stringify({ vault: 'other-vault', appId: 'sample-app', testBuild: true })
  )
  await expect(resetPhoneBatchSyncState('sample-vault', 'sample-lock', wrong)).rejects.toThrow(
    'vault identity'
  )
  expect(wrong).toHaveBeenCalledOnce()
  for (const identity of [
    { vault: 'sample-vault', appId: 'sample-app', testBuild: false },
    { vault: 'sample-vault', appId: 'documents/../other', testBuild: true },
  ]) {
    const unsafe = vi.fn(async () => JSON.stringify(identity))
    await expect(resetPhoneBatchSyncState('sample-vault', 'sample-lock', unsafe)).rejects.toThrow(
      'vault identity'
    )
    expect(unsafe).toHaveBeenCalledOnce()
  }
})

it('runs the guarded phone-pool wipe before files and checks its private-root result', async () => {
  const run = vi.fn(async (code: string) =>
    code.includes('wipePhonePool')
      ? JSON.stringify({ paths: ['.abele-sync'] })
      : JSON.stringify({ vault: 'sample-vault', appId: 'sample-app', testBuild: true })
  )
  await resetPhoneBatchSyncState('sample-vault', 'sample-lock', run)
  expect(run).toHaveBeenCalledTimes(2)
  expect(run.mock.calls[1][0]).toContain('wipePhonePool')
  expect(run.mock.calls[1][0]).toContain('sample-app')
  await expect(
    resetPhoneBatchSyncState('sample-vault', 'sample-lock', async (code) =>
      JSON.stringify(
        code.includes('wipePhonePool')
          ? { paths: [] }
          : { vault: 'sample-vault', appId: 'sample-app', testBuild: true }
      )
    )
  ).rejects.toThrow('private root')
})
