import { expect, it, vi } from 'vitest'
import { resetPhoneBatchSyncState } from '../e2e/helpers/phoneBatchReset'

it('requires a lease and refuses a loaded vault other than the phone pool', async () => {
  const run = vi.fn()
  await expect(resetPhoneBatchSyncState('sample-vault', '', run)).rejects.toThrow('lease')
  expect(run).not.toHaveBeenCalled()
  const wrong = vi.fn(async () =>
    JSON.stringify({
      vault: 'other-vault',
      appId: 'sample-app',
      apiMatch: true,
      installedGeneration: 42,
      pageGeneration: 42,
    })
  )
  await expect(resetPhoneBatchSyncState('sample-vault', 'sample-lock', wrong)).rejects.toThrow(
    'vault: expected "sample-vault", actual "other-vault"'
  )
  expect(wrong).toHaveBeenCalledOnce()
  for (const identity of [
    {
      vault: 'sample-vault',
      appId: 'sample-app',
      apiMatch: false,
      installedGeneration: 42,
      pageGeneration: 42,
    },
    {
      vault: 'sample-vault',
      appId: 'documents/../other',
      apiMatch: true,
      installedGeneration: 42,
      pageGeneration: 42,
    },
  ]) {
    const unsafe = vi.fn(async () => JSON.stringify(identity))
    await expect(resetPhoneBatchSyncState('sample-vault', 'sample-lock', unsafe)).rejects.toThrow(
      identity.apiMatch
        ? 'appId: expected 1-128 characters'
        : 'build API: expected true, actual false'
    )
    expect(unsafe).toHaveBeenCalledOnce()
  }
})

it('runs the guarded phone-pool wipe before files and checks its private-root result', async () => {
  const run = vi.fn(async (code: string) =>
    code.includes('wipePhonePool')
      ? JSON.stringify({ paths: ['.abele-sync'] })
      : JSON.stringify({
          vault: 'sample-vault',
          appId: 'sample-app',
          apiMatch: true,
          installedGeneration: 42,
          pageGeneration: 42,
        })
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
          : {
              vault: 'sample-vault',
              appId: 'sample-app',
              apiMatch: true,
              installedGeneration: 42,
              pageGeneration: 42,
            }
      )
    )
  ).rejects.toThrow('private root')
})

it('reports every failed identity predicate with expected and actual values', async () => {
  const identity = {
    vault: 'other-vault',
    appId: 'documents/../other',
    apiMatch: false,
    installedGeneration: 41,
    pageGeneration: 42,
  }
  const run = vi.fn(async () => JSON.stringify(identity))
  const error = await resetPhoneBatchSyncState('sample-vault', 'sample-lock', run).catch(String)
  expect(error).toContain('vault: expected "sample-vault", actual "other-vault"')
  expect(error).toContain(
    'appId: expected 1-128 characters matching [A-Za-z0-9_-]+ or documents/[A-Za-z0-9_-]+, actual "documents/../other"'
  )
  expect(error).toContain('build API: expected true, actual false')
  expect(error).toContain('build generation: expected 42, actual 41')
  expect(run).toHaveBeenCalledOnce()
})

it('refuses a missing build generation even when both generation fields are absent', async () => {
  const run = vi.fn(async () =>
    JSON.stringify({ vault: 'sample-vault', appId: 'sample-app', apiMatch: true })
  )
  await expect(resetPhoneBatchSyncState('sample-vault', 'sample-lock', run)).rejects.toThrow(
    'build generation: expected undefined, actual undefined'
  )
  expect(run).toHaveBeenCalledOnce()
})

it('uses one page generation snapshot when the host time origin changes rounding', async () => {
  let reads = 0
  const api = {}
  const page = {
    __e2eInstalledBuild: { generation: 42.6, apiRef: new WeakRef(api) },
    __e2ePageGeneration: 42.6,
  }
  const app = { vault: { getName: () => 'sample-vault' }, appId: 'sample-app' }
  const host = {
    get timeOrigin() {
      return ++reads === 1 ? 42 : 43
    },
  }
  const run = vi.fn(async (code: string) => {
    if (code.includes('wipePhonePool')) return JSON.stringify({ paths: ['.abele-sync'] })
    return new Function('window', 'app', 'performance', 'return (' + code + ')')(
      { ...page, __abeleTest: api },
      app,
      host
    )
  })
  await expect(
    resetPhoneBatchSyncState('sample-vault', 'sample-lock', run)
  ).resolves.toBeUndefined()
  expect(reads).toBe(0)
})
