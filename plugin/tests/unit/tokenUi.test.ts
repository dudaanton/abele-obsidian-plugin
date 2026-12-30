import { expect, it, vi } from 'vitest'
import {
  TokenUi,
  connectionError,
  connectionStatusText,
  failureDetails,
  scopeName,
} from '@/sync/tokenUi'
import { TokenConnectionRegistry, TOKEN_REGISTRY_KEY } from '@/sync/tokenConnectionRegistry'
import { encodeAccessToken } from '@/sync/v2/contract'
import { MemoryStateStore, sha256 } from '@abele/sync-sdk/core'
import { ExecutableReview } from '@/sync/executableReview'
import { AttachmentConsent } from '@/sync/attachmentConsent'
import { tokenUiFixture } from '@/testing/tokenUiFixture'
import { deferred } from '../helpers/deferred'
import { LocalPlacementError } from '@/sync/localFolderPlacement'
import { tokenStatus } from '@/sync/tokenStatus'
import { readDeviceScope } from '@/sync/deviceScope'

it('saves the selected device scope before starting a newly connected engine', async () => {
  const { ui, registry } = setup()
  const only = [{ id: 'sample-folder', kind: 'folder' as const, path: 'Garden' }]
  const started = vi.fn(async () => {
    const record = registry.records()[0]
    expect(readDeviceScope(registry.storage(record.id))).toEqual(only)
  })
  ui.connectionsChanged = started
  const change = vi.spyOn(ui.deviceScopes, 'change').mockImplementation(async (id, items) => {
    expect(readDeviceScope(registry.storage(id))).toEqual(items)
    await ui.connectionsChanged()
  })
  await Reflect.apply(ui.connect, ui, [token, undefined, only])
  expect(change).toHaveBeenCalledWith(registry.records()[0].id, only, undefined)
  expect(started).toHaveBeenCalledOnce()
  const restored = TokenConnectionRegistry.open(registry.localStorage)
  expect(readDeviceScope(restored.storage(restored.records()[0].id))).toEqual(only)
})

it('counts held and waiting work in hidden shared members without counting it twice', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  await ui.connect(secondToken)
  const [leader, member] = registry.records()
  ui.itemSets.store.create(
    leader.id,
    'Sample set',
    [
      { id: 'first', kind: 'folder', scopeId: 'first', path: 'First' },
      { id: 'second', kind: 'folder', scopeId: 'second', path: 'Second' },
    ],
    { first: leader.id, second: member.id }
  )
  registry.setStatus(leader.id, 'idle')
  registry.setStatus(member.id, 'idle')
  ui.publish(leader.id, {
    pending: 1,
    notSynced: [
      { path: 'first.bin', kind: 'too-large', direction: 'out', since: '2026-01-01T00:00:00Z' },
    ],
  })
  ui.publish(member.id, {
    pending: 2,
    heldDeletes: 1,
    deferred: 1,
    notSynced: [
      { path: 'second.bin', kind: 'too-large', direction: 'out', since: '2026-01-01T00:00:00Z' },
      { path: 'waiting.bin', kind: 'waiting', direction: 'out', since: '2026-01-01T00:00:00Z' },
    ],
  })
  ui.refresh()
  expect(ui.rows.value).toHaveLength(1)
  expect(tokenStatus(ui)).toMatchObject({
    notSynced: 2,
    waits: 1,
    pending: 3,
    heldDeletes: 1,
    deferred: 1,
  })
  ui.publish(member.id, { pending: 0, heldDeletes: 0, deferred: 0, notSynced: [] })
  expect(tokenStatus(ui)).toMatchObject({
    notSynced: 1,
    waits: 0,
    pending: 1,
    heldDeletes: 0,
    deferred: 0,
  })
})

it('coalesces 1000 progress callbacks before reading or validating registry state', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  vi.useFakeTimers()
  const records = vi.spyOn(registry, 'records')
  const validated = vi.spyOn(registry as unknown as { validated(): unknown }, 'validated')
  const publish = vi.spyOn(ui, 'publish')
  const refresh = vi.spyOn(ui, 'refresh')
  const reviews = vi.spyOn(ui, 'refreshReviews').mockResolvedValue()
  try {
    for (let completed = 0; completed < 1000; completed++)
      ui.queueProgress(id, () => ui.publish(id, { completed, total: 1000 }))
    expect(records).not.toHaveBeenCalled()
    expect(validated).not.toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(16)
    expect(publish).toHaveBeenCalledOnce()
    expect(refresh).not.toHaveBeenCalled()
    await vi.runAllTimersAsync()
    expect(refresh).toHaveBeenCalledOnce()
    expect(reviews).toHaveBeenCalledOnce()
    expect(validated.mock.calls.length).toBeLessThan(20)
    expect(ui.activity.value[id]).toMatchObject({ completed: 999, total: 1000 })
  } finally {
    ui.cancelProgress()
    vi.useRealTimers()
  }
})

it('shows a safety stop immediately and cancels older progress during a burst', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  vi.useFakeTimers()
  try {
    for (let pending = 0; pending < 1000; pending++)
      ui.queueProgress(id, () => ui.publish(id, { pending, error: undefined }))
    registry.setStatus(id, 'error')
    ui.publish(id, { safetyStop: 'Sample safety stop', error: 'Sample safety stop' })
    expect(ui.activity.value[id]?.safetyStop).toBe('Sample safety stop')
    expect(ui.rows.value.find((row) => row.id === id)?.status).toBe('error')
    await vi.runAllTimersAsync()
    expect(ui.activity.value[id]?.error).toBe('Sample safety stop')
  } finally {
    ui.cancelProgress()
    vi.useRealTimers()
  }
})

it('does not run queued progress after teardown or resurrect a forgotten connection', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  vi.useFakeTimers()
  const work = vi.fn()
  try {
    ui.queueProgress(id, work)
    ui.cancelProgress()
    await vi.runAllTimersAsync()
    expect(work).not.toHaveBeenCalled()
    ui.queueProgress(id, () => ui.publish(id, { pending: 1 }))
    await ui.disconnect(id)
    await vi.runAllTimersAsync()
    expect(ui.activity.value[id]).toBeUndefined()
  } finally {
    ui.cancelProgress()
    vi.useRealTimers()
  }
})

it('keeps the final transfer clear when a control status cancels older engine ticks', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  vi.useFakeTimers()
  try {
    ui.queueProgress(id, () => ui.publish(id, { pending: 8 }))
    ui.queueProgress(id, () => ui.publish(id, { comparison: undefined }), 'transfer')
    ui.cancelProgress(id, 'engine')
    await vi.runAllTimersAsync()
    expect(ui.activity.value[id]?.pending).toBeUndefined()
    expect(Object.hasOwn(ui.activity.value[id], 'comparison')).toBe(true)
    expect(ui.activity.value[id].comparison).toBeUndefined()
  } finally {
    ui.cancelProgress()
    vi.useRealTimers()
  }
})

it('clears a completed transfer immediately and never replays its queued old phase', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  vi.useFakeTimers()
  try {
    for (let completed = 0; completed < 1000; completed++)
      ui.publishTransfer(id, { stage: 'Uploading files', completed, total: 1000 })
    await vi.advanceTimersByTimeAsync(16)
    expect(ui.activity.value[id]?.transfer?.completed).toBe(999)
    ui.publishTransfer(id, { stage: 'Committing changes', completed: 1000, total: 1000 })
    ui.publishTransfer(id, undefined)
    expect(ui.activity.value[id]?.transfer).toBeUndefined()
    await vi.runAllTimersAsync()
    expect(ui.activity.value[id]?.transfer).toBeUndefined()
  } finally {
    ui.cancelProgress()
    vi.useRealTimers()
  }
})

it('keeps the latest queued status when unrelated file-list metadata finishes', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  vi.useFakeTimers()
  try {
    ui.queueProgress(id, () => ui.publish(id, { pending: 9 }))
    ui.publish(id, { notSynced: [], notSyncedLoading: false })
    await vi.runAllTimersAsync()
    expect(ui.activity.value[id]).toMatchObject({ pending: 9, notSynced: [] })
  } finally {
    ui.cancelProgress()
    vi.useRealTimers()
  }
})

it('coalesces queued review refreshes and reruns once for changes arriving during a read', async () => {
  const { ui } = setup()
  const gate = deferred<void>(),
    entered = deferred<void>()
  const refresh = vi
    .spyOn(ui as unknown as { refreshReviewsNow(): Promise<void> }, 'refreshReviewsNow')
    .mockImplementationOnce(async () => {
      entered.resolve()
      await gate.promise
    })
    .mockResolvedValue()
  const first = ui.refreshReviews()
  await entered.promise
  const waiting = Array.from({ length: 1000 }, () => ui.refreshReviews())
  expect(refresh).toHaveBeenCalledOnce()
  gate.resolve()
  await Promise.all([first, ...waiting])
  expect(refresh).toHaveBeenCalledTimes(2)
})

it('does not begin a deferred review refresh after host teardown', async () => {
  const { ui } = setup()
  const refresh = vi
    .spyOn(ui as unknown as { refreshReviewsNow(): Promise<void> }, 'refreshReviewsNow')
    .mockResolvedValue()
  const pending = ui.refreshReviews()
  ui.cancelProgress()
  await pending
  expect(refresh).not.toHaveBeenCalled()
})

it.each([false, true])(
  'persists pause without a drain when no runtime exists (enrolled=%s)',
  async (enrolled) => {
    const { ui, registry, data } = setup()
    if (enrolled) await ui.connect(token)
    else registry.add()
    const id = registry.records()[0].id
    expect(ui.runtimes.size).toBe(0)
    await ui.pause(id, true)
    expect(registry.records()[0].paused).toBe(true)
    expect(registry.records()[0].status).toBe(enrolled ? 'paused' : 'needs-token')
    const reopened = TokenConnectionRegistry.open({
      loadLocalStorage: (key) => structuredClone(data.get(key) ?? null),
      saveLocalStorage: (key, value) => {
        data.set(key, structuredClone(value))
      },
    })
    expect(reopened.records()[0].paused).toBe(true)
    await ui.pause(id, false)
    expect(registry.records()[0].paused).toBe(false)
  }
)

it('lets settings acknowledge a durable resume without waiting for exchange', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  registry.setPaused(id, true)
  const pause = vi.fn(async () => {
    expect(registry.records()[0].paused).toBe(false)
  })
  ui.runtimes.set(id, { pause } as never)
  await ui.pause(id, false, { waitForExchange: false })
  expect(pause).toHaveBeenCalledWith(false, { waitForExchange: false })
})

it('does not publish a pause acknowledgement before the runtime durability drain', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  registry.setStatus(id, 'idle')
  const release = deferred<void>(),
    entered = deferred<void>()
  ui.runtimes.set(id, {
    pause: async () => {
      entered.resolve()
      await release.promise
    },
  } as never)
  const pause = ui.pause(id, true)
  try {
    await entered.promise
    // The durable intent admits the control action before it reaches the engine.
    // Only the status acknowledges that already-issued disk work has stopped.
    expect(registry.records()[0].paused).toBe(true)
    expect(registry.records()[0].status).toBe('syncing')
    expect(connectionStatusText(registry.records()[0])).toBe('Syncing')
    release.resolve()
    await pause
    expect(registry.records()[0].paused).toBe(true)
    expect(registry.records()[0].status).toBe('paused')
  } finally {
    release.resolve()
    await pause
  }
})

it('does not acknowledge an older pause after a newer resume reaches the runtime', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const [{ id }] = registry.records()
  const drain = deferred<void>()
  const stopping = deferred<void>()
  const resuming = deferred<void>()
  ui.runtimes.set(id, {
    pause: async (paused: boolean) => {
      if (paused) stopping.resolve()
      else resuming.resolve()
      await drain.promise
    },
  } as never)
  const pause = ui.pause(id, true)
  await stopping.promise
  const resume = ui.pause(id, false, { waitForExchange: false })
  try {
    await resuming.promise
    expect(registry.records()[0].status).toBe('syncing')
    drain.resolve()
    await Promise.all([pause, resume])
    expect(registry.records()[0]).toMatchObject({ paused: false, status: 'syncing' })
  } finally {
    drain.resolve()
    await Promise.allSettled([pause, resume])
  }
})

it('keeps item and scope rows syncing while a saved pause intent is not yet acknowledged', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  registry.setPaused(id, true)
  registry.setStatus(id, 'syncing')
  Reflect.get(ui.itemSets, 'departed').set(id, [
    { id: 'kept', kind: 'file', path: 'notes/kept.md', state: { kind: 'detached' } },
  ])
  expect(ui.itemSets.items(id)?.[0].state.kind).toBe('syncing')
  ui.itemSets.store.create(
    id,
    'Sample set',
    [{ id: 'first', kind: 'folder', scopeId: 'sample-root', path: 'notes' }],
    { first: id }
  )
  ui.itemSets.store.pause(id, 'first', true)
  expect(ui.itemSets.items(id)?.find((item) => item.id === 'first')?.state.kind).toBe('syncing')
  registry.setStatus(id, 'paused')
  expect(ui.itemSets.items(id)?.find((item) => item.id === 'first')?.state.kind).toBe('paused')
})

it('explains a failed member on its idle connection leader and clears the explanation after recovery', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  await ui.connect(secondToken)
  const [leader, member] = registry.records()
  ui.itemSets.store.create(
    leader.id,
    'Sample set',
    [
      { id: 'first', kind: 'folder', scopeId: 'first', path: 'First' },
      { id: 'second', kind: 'folder', scopeId: 'second', path: 'Second' },
    ],
    { first: leader.id, second: member.id }
  )
  registry.setStatus(leader.id, 'idle')
  registry.setStatus(member.id, 'error')
  ui.refresh()
  expect(ui.connectionActivity(leader.id)?.error).toBe(connectionError({}))
  ui.publish(member.id, {
    error: 'Sample recovery is required',
    failure: { reason: 'sample owner' },
  })
  expect(ui.rows.value.find((row) => row.id === leader.id)?.status).toBe('error')
  expect(ui.connectionActivity(leader.id)?.error).toBe('Sample recovery is required')
  expect(ui.connectionActivity(leader.id)?.failure?.reason).toBe('sample owner')
  expect(tokenStatus(ui).lastError).toBe('Sample recovery is required')
  expect(ui.activity.value[leader.id]?.error).toBeUndefined()
  registry.setStatus(member.id, 'idle')
  ui.publish(member.id, { error: undefined, failure: undefined })
  expect(ui.connectionActivity(leader.id)?.error).toBeUndefined()
})

it('drains a retry before inspecting disconnect safety without discarding local state', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  const order: string[] = []
  Reflect.set(ui, 'prepareDisconnect', async () => {
    order.push('drain')
    expect(registry.records().some((one) => one.id === id)).toBe(true)
  })
  ui.connectionChangeGuard = async () => {
    expect(order).toEqual(['drain'])
    order.push('inspect')
  }
  await ui.disconnect(id)
  expect(order).toEqual(['drain', 'inspect'])
  expect(registry.records()).toEqual([])
})

it('keeps bounded stack frames and the cause chain for a startup failure', () => {
  const cause = Object.assign(new Error('saved row is unreadable'), { code: 'io' })
  const wrapper = new Error('Could not finish starting sync', { cause })
  expect(failureDetails(wrapper)).toMatchObject({
    reason: 'saved row is unreadable',
    kind: 'Error',
    code: 'io',
    stack: expect.arrayContaining([expect.stringContaining('saved row is unreadable')]),
    causes: [
      { kind: 'Error', message: 'Could not finish starting sync' },
      { kind: 'Error', message: 'saved row is unreadable', code: 'io' },
    ],
  })
  expect(failureDetails(wrapper).stack?.length).toBeLessThanOrEqual(8)
})

it('keeps the cause text when a shared-item manual sync fails', async () => {
  const { ui } = setup()
  vi.spyOn(ui.itemSets.store, 'get').mockReturnValue({
    items: [{ recordId: 'sample-record', detached: false }],
  } as never)
  vi.spyOn(ui.itemSets, 'refresh').mockResolvedValue(false)
  vi.spyOn(
    ui as unknown as { syncRecord(id: string): Promise<void> },
    'syncRecord'
  ).mockRejectedValue(new Error('sample locked ignore file'))
  await expect(ui.sync('sample-set')).rejects.toThrow('sample locked ignore file')
})

it('publishes offline when shared-item discovery fails before the engine starts', async () => {
  const { ui, registry } = setup()
  const reachability = vi.fn()
  ui.discoveryReachabilityChanged = reachability
  await ui.connect(token)
  const id = registry.records()[0].id
  registry.setStatus(id, 'idle')
  ui.refresh()
  vi.spyOn(ui.itemSets.store, 'get').mockReturnValue({
    items: [{ recordId: id, detached: false }],
  } as never)
  vi.spyOn(ui.itemSets, 'refresh').mockRejectedValue(
    Object.assign(new Error('sample disconnected'), { code: 'offline' })
  )
  await expect(ui.sync(id)).rejects.toThrow('sample disconnected')
  expect(registry.records().find((row) => row.id === id)?.status).toBe('offline')
  expect(ui.activity.value[id]?.error).toBeTruthy()
  expect(reachability).toHaveBeenLastCalledWith([id], false)
  vi.mocked(ui.itemSets.refresh).mockResolvedValue(false)
  ui.runtimes.set(id, { sync: async () => {} } as never)
  await ui.sync(id)
  expect(reachability).toHaveBeenLastCalledWith([id], true)
  vi.mocked(ui.itemSets.refresh).mockResolvedValue(true)
  ui.connectionsChanged = async () => {
    throw Object.assign(new Error('local startup cancelled'), { code: 'offline' })
  }
  reachability.mockClear()
  await expect(ui.sync(id)).rejects.toThrow('local startup cancelled')
  expect(reachability.mock.calls).toEqual([[[id], true]])
})

it('refuses explicit sync while paused without starting or sending work', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  registry.setPaused(id, true)
  const sync = vi.fn(async () => {})
  ui.retryConnection = async () => {
    expect(registry.records()[0].paused).toBe(true)
    ui.runtimes.set(id, { sync } as never)
  }
  await expect(ui.sync(id)).rejects.toThrow(/paused/i)
  expect(sync).not.toHaveBeenCalled()
  expect(ui.runtimes.has(id)).toBe(false)
  expect(registry.records()[0].paused).toBe(true)
})

it('refuses a manual exchange when pause arrives while runtime startup is pending', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  const sync = vi.fn(async () => {})
  ui.retryConnection = async () => {
    registry.setPaused(id, true)
    ui.runtimes.set(id, { sync } as never)
  }
  await expect(ui.sync(id)).rejects.toThrow(/paused/i)
  expect(sync).not.toHaveBeenCalled()
  expect(registry.records()[0].paused).toBe(true)
})

it('does not resurrect departed activity when an older review refresh fails', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  const pending = deferred<void>()
  vi.spyOn(ui, 'refreshReviews')
    .mockImplementationOnce(() => pending.promise)
    .mockResolvedValue(undefined)
  ui.publish(id, { pending: 2 })
  await ui.disconnect(id)
  pending.reject(new Error('old refresh failed'))
  await Promise.resolve()
  expect(ui.activity.value).toEqual({})
})

it('uses the connection status line for restored server and local files', () => {
  const row = { status: 'syncing', paused: false }
  expect(
    connectionStatusText(row, {
      reconciliation: { phase: 'requested', reason: 'server generation changed' },
    })
  ).toBe('The server was restored from a backup — checking files')
  expect(
    connectionStatusText(row, {
      reconciliation: { phase: 'review', reason: 'explicit reconciliation' },
    })
  ).toBe('Checking restored files')
  expect(
    connectionStatusText(row, {
      reconciliation: { phase: 'complete', reason: 'explicit reconciliation' },
    })
  ).toBe('Syncing')
  expect(connectionError({ code: 'scope_deleted' })).toBe(
    'Deleted on the server. Every file stays on this device.'
  )
})

it('keeps paused status ahead of stale comparison counters', () => {
  expect(
    connectionStatusText(
      { status: 'paused', paused: true },
      {
        comparison: { completed: 1, total: 20 },
      }
    )
  ).toBe('Paused')
})

it('waits for the engine to settle before displaying paused', () => {
  expect(connectionStatusText({ status: 'syncing', paused: true })).toBe('Syncing')
})

it('names a granted folder or group the server no longer shows to its issuer', () => {
  expect(scopeName({ kind: 'folder', id: 'moved', path: '(unavailable)' })).toBe(
    'Folder outside this connection'
  )
  expect(scopeName({ kind: 'group', id: 'moved', path: '(unavailable)' })).toBe(
    'Group outside this connection'
  )
  expect(scopeName({ kind: 'folder', id: 'kept', path: 'Shared' })).toBe('Folder: Shared')
})

it('shows the reason a local placement was refused', () => {
  const reason = 'The folder overlaps another connection; sync remains stopped'
  expect(connectionError(new LocalPlacementError(reason))).toBe(reason)
})

it('retains the failed connect stage cause when no connection could be added', async () => {
  const { ui, registry } = setup()
  ui.connectionChangeGuard = async () => {
    throw new Error('Native inventory read failed')
  }
  await expect(ui.connect(token)).rejects.toThrow('Checking the vault')
  expect(registry.records()).toEqual([])
  expect(ui.connectFailure).toMatchObject({ reason: 'Native inventory read failed' })
})

it('reconciles host sessions after disconnect removes a placed connection', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  registry.setScopePath(id, 'Shared')
  registry.setLocalRoot(id, 'Moved')
  registry.setRootIssue(id, { kind: 'moved', path: 'Moved' })
  const drained = vi.fn(async () => {})
  ui.runtimes.set(id, { disconnect: drained } as never)
  ui.connectionChangeGuard = async () => {}
  const changed = vi.fn(async () => {
    expect(drained).toHaveBeenCalledOnce()
    expect(registry.records()).toEqual([])
  })
  ui.connectionForgotten = changed
  await ui.disconnect(id)
  expect(changed).toHaveBeenCalledOnce()
})

it('shows review and question paths at the local placement while keeping their source binding canonical', async () => {
  const { ui } = setup()
  const candidate = {
    id: 'review',
    path: 'Shared/code.js',
    previousPath: 'Shared/old.js',
    source: { id: 'connection', scope: { path: 'Shared' } },
  }
  const question = {
    id: 'question',
    path: 'Shared/image.png',
    source: { id: 'connection', scope: { path: 'Shared' } },
  }
  Object.assign(ui, {
    reviews: {
      executables: { state: async () => [], pending: async () => [candidate] },
      attachments: { pending: async () => [question] },
    },
  })
  ui.runtimes.set('connection', {
    localPath: (path: string) => path.replace(/^Shared(?=\/|$)/, 'Moved'),
  } as never)
  await ui.refreshReviews()
  expect(ui.candidates.value[0]).toMatchObject({
    path: 'Moved/code.js',
    previousPath: 'Moved/old.js',
    source: { scope: { path: 'Shared' } },
  })
  expect(ui.questions.value[0]).toMatchObject({
    path: 'Moved/image.png',
    source: { scope: { path: 'Shared' } },
  })
  expect(candidate.path).toBe('Shared/code.js')
  expect(question.path).toBe('Shared/image.png')
})

it('distinguishes a cut-off response body from an unreachable server', () => {
  expect(
    connectionError(
      Object.assign(new Error('GET /v2/connection was cut off before its body arrived'), {
        code: 'offline',
      })
    )
  ).toBe('The server response was cut off before it finished. Try syncing again.')
})

function setup() {
  const data = new Map<string, unknown>(),
    keys = new Map<string, string>()
  const registry = TokenConnectionRegistry.open({
    loadLocalStorage: (key) => structuredClone(data.get(key) ?? null),
    saveLocalStorage: (key, value) => {
      data.set(key, structuredClone(value))
    },
  })
  const transport = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          protocol: 2,
          token_id: 'sample-token',
          space_id: 'sample-space',
          scope: { kind: 'folder', id: 'root', path: '/' },
          status: 'active',
          limits: { max_file_bytes: 1000, quota_bytes: null },
        })
      )
  )
  const ui = new TokenUi(
    registry,
    {
      get: (id) => keys.get(id) ?? null,
      set: (id, value) => {
        keys.set(id, value)
      },
      remove: (id) => {
        keys.delete(id)
      },
    },
    transport
  )
  return { ui, registry, keys, transport, data }
}
const token = encodeAccessToken({
  v: 1,
  address: 'https://sync.example',
  key: 'a'.repeat(43),
  scope: { kind: 'folder', id: 'root', path: '/' },
})
const secondToken = encodeAccessToken({
  v: 1,
  address: 'https://second.example',
  key: 'b'.repeat(43),
  scope: { kind: 'folder', id: 'root', path: '/' },
})
it('Sync now waits for startup and completes an exchange instead of returning at activation', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  const sync = vi.fn(async () => {})
  ui.retryConnection = async () => {
    ui.runtimes.set(id, { sync } as never)
  }
  await ui.sync(id)
  expect(sync).toHaveBeenCalledOnce()
})
it('materializes before departure despite concurrent exchange status updates', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  ui.connectionChangeGuard = async () => {
    registry.setStatus(id, 'syncing')
  }
  await ui.disconnect(id)
  expect(registry.records()).toEqual([])
})
it('still refuses departure when the connection policy changes during materialization', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  ui.connectionChangeGuard = async () => {
    registry.setPaused(id, true)
  }
  await expect(ui.disconnect(id)).rejects.toThrow('Connection changed')
  expect(registry.records()).toHaveLength(1)
})
it('exposes safe synchronous startup timings and status for the test hook', async () => {
  const { ui } = setup()
  await ui.connect(token)
  const id = ui.rows.value[0].id
  ui.startupStage(id, 'Checking the vault')
  ui.inspectionProgress(id, 12, 12023)
  expect(ui.startupSnapshot()[0].statusText).toBe('Checking the vault… 12/12023')
  ui.finishStartup(id, 'failed')
  expect(ui.startupSnapshot()[0].startupTimings).toEqual([
    expect.objectContaining({ stage: 'Checking the vault', outcome: 'failed' }),
  ])
  expect(JSON.stringify(ui.startupSnapshot())).not.toContain('a'.repeat(43))
})
for (const stage of ['first guard', 'second guard', 'server']) {
  it(`bounds a hung ${stage} without late enrollment`, async () => {
    vi.useFakeTimers()
    try {
      const { ui, registry, keys, transport } = setup()
      let release!: () => void
      const hung = new Promise<void>((resolve) => {
        release = resolve
      })
      let calls = 0
      ui.connectionChangeGuard = async () => {
        calls++
        if (stage === 'first guard' || (stage === 'second guard' && calls === 2)) await hung
      }
      if (stage === 'server')
        transport.mockImplementationOnce(async () => {
          await hung
          return new Response('{}')
        })
      const result = ui.connect(token).catch((error) => error)
      await vi.advanceTimersByTimeAsync(10001)
      expect(connectionError(await result)).toContain(stage === 'server' ? 'reachable' : 'vault')
      release()
      await vi.advanceTimersByTimeAsync(1)
      expect(registry.records()).toEqual([])
      expect(keys.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
}
it('saves without waiting for startup and reports a hung engine', async () => {
  vi.useFakeTimers()
  try {
    const { ui, registry } = setup()
    ui.connectionsChanged = () => new Promise(() => {})
    let finished = false
    void ui.connect(token).then(() => {
      finished = true
    })
    await vi.advanceTimersByTimeAsync(1)
    expect(finished).toBe(true)
    expect(registry.records()[0].status).toBe('joining')
    await vi.advanceTimersByTimeAsync(10001)
    expect(registry.records()[0].status).toBe('error')
    expect(ui.activity.value[registry.records()[0].id].error).toContain('starting sync')
  } finally {
    vi.useRealTimers()
  }
})
it('reuses an already connected token and its existing ledger when pasted again', async () => {
  const { ui, registry, keys } = setup()
  await ui.connect(token)
  const before = registry.records()[0]
  await ui.connect(token)
  expect(registry.records()).toEqual([before])
  expect(keys.size).toBe(1)
})

it('connects by token, persists the connection and does not retain pasted text in UI state', async () => {
  const { ui, registry, keys } = setup()
  await ui.connect(token)
  expect(ui.rows.value).toHaveLength(1)
  expect(registry.records()[0].scope?.path).toBe('/')
  expect(keys.size).toBe(1)
  expect(JSON.stringify(ui.rows.value)).not.toContain('a'.repeat(43))
})
it('rejects a bad token without disturbing existing connections or creating an empty row', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const before = registry.records()
  await expect(ui.connect('broken')).rejects.toThrow()
  expect(registry.records()).toEqual(before)
})

it('rejects changed selector hints before adding a connection row', async () => {
  const { ui, registry, transport } = setup()
  await ui.connect(token)
  const before = registry.records()
  transport.mockImplementationOnce(
    async () =>
      new Response(
        JSON.stringify({
          protocol: 2,
          token_id: 'sample-token',
          space_id: 'sample-space',
          scope: { kind: 'folder', id: 'different-root', path: '/' },
          status: 'active',
          limits: { max_file_bytes: 1000, quota_bytes: null },
        })
      )
  )
  await expect(ui.connect(token)).rejects.toThrow()
  expect(registry.records()).toEqual(before)
})
it('pauses independently and disconnects only the selected connection and its key', async () => {
  const { ui, registry, keys } = setup()
  await ui.connect(secondToken)
  await ui.connect(token)
  const [first, second] = registry.records()
  await ui.pause(first.id, true)
  expect(registry.records()[1].paused).toBe(false)
  await ui.disconnect(first.id)
  expect(registry.records()).toEqual([second])
  expect(keys.size).toBe(1)
})
it('pauses a stored item whose ID matches a synthetic scope row', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const [{ id }] = registry.records()
  const itemId = 'scope:' + id
  ui.itemSets.store.create(
    id,
    'Sample set',
    [{ id: itemId, kind: 'folder', scopeId: 'root', path: 'Sample' }],
    { [itemId]: id }
  )
  await ui.pause(id, true)
  expect(ui.itemSets.store.get(id)?.items[0].paused).toBe(true)
  await ui.itemSets.pauseItem(id, itemId, false)
  expect(ui.itemSets.store.get(id)?.items[0].paused).toBe(false)
})

it('lets the global command pause a bound engine during the exchange it resumed', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const [{ id }] = registry.records()
  registry.setPaused(id, true)
  registry.setStatus(id, 'paused')
  const exchange = deferred<void>()
  const pause = vi.fn(async (paused: boolean, options?: { waitForExchange?: boolean }) => {
    if (!paused && options?.waitForExchange !== false) await exchange.promise
  })
  ui.bind(id, { pause } as never)
  try {
    const resuming = ui.togglePauseFromCommand()
    await vi.waitFor(() => expect(pause).toHaveBeenCalledWith(false, { waitForExchange: false }))
    await ui.togglePauseFromCommand()
    expect(pause).toHaveBeenCalledWith(true, { waitForExchange: false })
    await resuming
  } finally {
    exchange.resolve()
  }
})

it('retries a safety-stopped runtime without holding the interactive pause queue', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const [{ id }] = registry.records()
  registry.setPaused(id, true)
  registry.storage(id).saveLocalStorage('abele-sync-token-state:startup-stop', 'Sample stop')
  const retry = deferred<void>()
  ui.retryConnection = vi.fn(() => retry.promise)
  await ui.pause(id, false, { waitForExchange: false })
  expect(ui.retryConnection).toHaveBeenCalledWith(id, expect.any(Function), expect.any(Function))
  retry.reject(Error('Sample restart failure'))
  await vi.waitFor(() => expect(ui.activity.value[id]?.error).toContain('Sample restart failure'))
})

it('keeps a safety restart owed when pause wins before startup', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const [{ id }] = registry.records()
  const storage = registry.storage(id)
  const stop = 'abele-sync-token-state:startup-stop'
  storage.saveLocalStorage(stop, 'Sample stop')
  const first = deferred<void>()
  const started = vi.fn()
  let attempts = 0
  ui.retryConnection = async (_id, guard, prepare) => {
    if (++attempts === 1) await first.promise
    guard()
    prepare?.()
    started()
  }
  await ui.pause(id, false, { waitForExchange: false })
  await ui.pause(id, true)
  first.resolve()
  expect(storage.loadLocalStorage(stop)).toBe('Sample stop')
  expect(started).not.toHaveBeenCalled()
  await ui.pause(id, false)
  expect(started).toHaveBeenCalledOnce()
  expect(storage.loadLocalStorage(stop)).toBeNull()
})

it('reconciles the runtime when a scoped item is resumed under a paused parent', async () => {
  const { ui, registry, keys, transport } = setup()
  await ui.connect(token)
  await ui.connect(secondToken)
  const [parent, child] = registry.records()
  const siblingScope = { kind: 'folder' as const, id: 'sibling', path: 'Sibling' }
  const sibling = registry.add(true)
  const secrets = {
    get: (id: string) => keys.get(id) ?? null,
    set: (id: string, value: string) => void keys.set(id, value),
    remove: (id: string) => void keys.delete(id),
  }
  registry.attach(
    sibling,
    {
      v: 1,
      address: 'https://sync.example',
      key: 'c'.repeat(43),
      scope: siblingScope,
    },
    {
      protocol: 2,
      token_id: 'sample-sibling',
      space_id: 'sample-space',
      scope: siblingScope,
      status: 'active',
      limits: { max_file_bytes: 1000, quota_bytes: null },
    },
    secrets
  )
  transport.mockClear()
  ui.itemSets.store.create(
    parent.id,
    'Sample set',
    [
      { id: 'sample', kind: 'folder', scopeId: child.scope!.id, path: '/Sample' },
      { id: 'sibling', kind: 'folder', scopeId: siblingScope.id, path: siblingScope.path },
    ],
    { sample: child.id, sibling }
  )
  registry.storage(child.id).saveLocalStorage('abele-sync-token-state:scope-owned-by', parent.id)
  registry.setPaused(parent.id, true)
  registry.storage(sibling).saveLocalStorage('abele-sync-token-state:scope-owned-by', parent.id)
  registry.setPaused(child.id, true)
  registry.setPaused(sibling, true)
  ui.itemSets.store.pause(parent.id, 'sample', true)
  ui.itemSets.store.pause(parent.id, 'sibling', true)
  const lease = {
    current: { records: [child.id, sibling] },
    cleanup: [],
  } as ReturnType<typeof ui.deviceScopes.state>
  const reopen = () => {
    const restored = new TokenUi(
      TokenConnectionRegistry.open(registry.localStorage),
      secrets,
      transport
    )
    vi.spyOn(restored.deviceScopes, 'state').mockReturnValue(lease)
    return restored
  }
  const restored = reopen()
  expect(restored.deviceScopes.runnable(child.id)).toBe(false)
  expect(restored.deviceScopes.runnable(sibling)).toBe(false)
  for (const status of ['syncing', 'joining'] as const) {
    registry.setStatus(sibling, status)
    expect(
      reopen()
        .registry.records()
        .find((record) => record.id === sibling)?.status
    ).toBe('paused')
    registry.setStatus(sibling, status)
    await restored.itemSets.pauseItem(parent.id, 'sibling', true)
    expect(registry.records().find((record) => record.id === sibling)?.status).toBe('paused')
  }
  restored.connectionsChanged = vi.fn(async (assertCurrent?: () => void) => {
    expect(typeof assertCurrent).toBe('function')
    expect(reopen().deviceScopes.runnable(child.id)).toBe(true)
    expect(reopen().deviceScopes.runnable(sibling)).toBe(false)
  })
  await restored.itemSets.pauseItem(parent.id, 'sample', false, { waitForExchange: false })
  expect(restored.connectionsChanged).toHaveBeenCalledOnce()
  const restarted = reopen()
  expect(restarted.deviceScopes.runnable(child.id)).toBe(true)
  expect(restarted.deviceScopes.runnable(sibling)).toBe(false)
  await expect(restarted.sync(sibling)).rejects.toThrow(/paused/i)
  // The legacy reader can still open the registry and sees its ordinary pause fields.
  const legacy = TokenConnectionRegistry.open(registry.localStorage)
  expect(legacy.records().find((record) => record.id === parent.id)?.paused).toBe(true)
  expect(legacy.records().find((record) => record.id === sibling)?.paused).toBe(true)
  // Lease replacement installs the records paused before calling its activation port.
  restarted.registry.setPaused(child.id, true)
  restarted.registry.setPaused(sibling, true)
  await restarted.deviceScopes['lease'](parent.id)['ports'].activate([child.id, sibling])
  expect(restarted.registry.records().find((record) => record.id === child.id)?.paused).toBe(false)
  expect(restarted.registry.records().find((record) => record.id === sibling)?.paused).toBe(true)
  expect(
    restarted.itemSets.items(parent.id)?.find((item) => item.id === 'sibling')?.state.kind
  ).toBe('paused')
  // An older writer changes membership without removing the unknown resume mark.
  restarted.itemSets.store.pause(parent.id, 'sample', true)
  expect(reopen().effectiveRuntimePause(child.id)).toBe(true)
  expect(reopen().deviceScopes.runnable(child.id)).toBe(false)
  await restarted.itemSets.pauseItem(parent.id, 'sample', false)
  expect(restarted.deviceScopes.effectivePause(parent.id, child.scope!, true)).toBe(true)
  expect(restarted.deviceScopes.effectivePause(parent.id, siblingScope)).toBe(true)
  expect(
    restarted.deviceScopes.effectivePause(parent.id, { kind: 'folder', id: 'new-folder' })
  ).toBe(true)
  await restarted.itemSets.pauseItem(parent.id, 'sibling', true)
  const drain = deferred<void>()
  const stop = vi.fn((paused: boolean) => (paused ? drain.promise : drain.promise.catch(() => {})))
  const siblingReached = deferred<void>()
  restarted.startingRuntimes.set(child.id, { pause: stop })
  const siblingStop = vi.fn(async () => {
    siblingReached.resolve()
    throw Error('Sample drain failed')
  })
  restarted.startingRuntimes.set(sibling, { pause: siblingStop })
  const failedPause = expect(restarted.pause(parent.id, true)).rejects.toThrow(
    /first drain failed.*sample drain failed/is
  )
  await siblingReached.promise
  const queuedResume = restarted.itemSets.pauseItem(parent.id, 'sample', false, {
    waitForExchange: false,
  })
  await vi.waitFor(() => expect(stop).toHaveBeenCalledWith(false, { waitForExchange: false }))
  drain.reject(Error('First drain failed'))
  await failedPause
  await queuedResume
  expect(stop).toHaveBeenCalledWith(false, { waitForExchange: false })
  expect(stop).toHaveBeenCalledWith(true, undefined)
  expect(siblingStop).toHaveBeenCalledWith(true, undefined)
  expect(restarted.registry.records().find((record) => record.id === sibling)?.status).not.toBe(
    'paused'
  )
  restarted.startingRuntimes.clear()
  await restarted.pause(parent.id, true)
  expect(reopen().deviceScopes.runnable(child.id)).toBe(false)
  restarted.startingRuntimes.set(sibling, {
    pause: vi.fn().mockRejectedValueOnce(Error('Sample resume failed')),
  })
  const reconcile = vi
    .spyOn(restarted, 'connectionsChanged')
    .mockRejectedValueOnce(Error('Sample startup failed'))
  await expect(restarted.pause(parent.id, false)).rejects.toThrow(
    /sample resume failed.*sample startup failed/is
  )
  expect(reconcile).toHaveBeenCalledOnce()
  restarted.startingRuntimes.clear()
  await restarted.pause(parent.id, false)
  expect(reopen().deviceScopes.runnable(child.id)).toBe(true)
  expect(reopen().deviceScopes.runnable(sibling)).toBe(true)
  expect(transport).not.toHaveBeenCalled()

  await restarted.pause(parent.id, true)
  await restarted.itemSets.pauseItem(parent.id, 'sample', false)
  let stopped = false
  const pauseRuntime = vi.fn(async (paused: boolean) => {
    await Promise.resolve()
    stopped = paused
  })
  restarted.startingRuntimes.set(child.id, { pause: pauseRuntime })
  const release = vi.spyOn(restarted, 'disconnectRuntime')
  const message = 'Resume this connection before uploading the selected files'
  vi.spyOn(restarted.deviceScopes, 'resolve').mockImplementationOnce(async () => {
    expect(stopped).toBe(true)
    expect(restarted.effectiveRuntimePause(child.id)).toBe(false)
    throw Error(message)
  })
  await expect(
    restarted.deviceScopes.change(parent.id, [
      { kind: 'folder', id: 'new-folder', path: 'New folder' },
    ])
  ).rejects.toThrow(message)
  expect(release).not.toHaveBeenCalled()
  expect(pauseRuntime.mock.calls.map(([paused]) => paused)).toEqual([true, false])
  expect(stopped).toBe(false)
})

it('uses plain reasons for connection errors', () => {
  expect(connectionError({ code: 'bad-token' })).toContain('incomplete')
  expect(connectionError({ code: 'unreachable' })).toContain('reachable')
  expect(connectionError({ code: 'revoked' })).toContain('closed')
  expect(connectionError({ code: 'too_large' })).toContain('too large')
  expect(connectionError({ code: 'quota_waiting' })).toContain('full')
})

it('resumes credential cleanup after disconnect is interrupted, without touching another connection', async () => {
  const { ui, registry, keys, transport } = setup()
  await ui.connect(secondToken)
  await ui.connect(token)
  const [first, second] = registry.records()
  ui.bind(first.id, {
    disconnect: async () => {
      throw new Error('interrupted')
    },
  } as never)
  await expect(ui.disconnect(first.id)).rejects.toThrow('interrupted')
  expect(registry.records()).toEqual([second])
  expect(keys.size).toBe(2)
  new TokenUi(
    registry,
    {
      get: (id) => keys.get(id) ?? null,
      set: (id, value) => {
        keys.set(id, value)
      },
      remove: (id) => {
        keys.delete(id)
      },
    },
    transport
  )
  expect(keys.size).toBe(1)
  expect(keys.get(second.secretReference)).toBeTruthy()
})

it('resumes the same interrupted connection when the token is pasted again', async () => {
  const { registry, transport, keys } = setup()
  let fail = true
  const secrets = {
    get: (id: string) => keys.get(id) ?? null,
    set: (id: string, value: string) => {
      if (fail) throw new Error('keychain unavailable')
      keys.set(id, value)
    },
    remove: (id: string) => {
      keys.delete(id)
    },
  }
  const ui = new TokenUi(registry, secrets, transport)
  await expect(ui.connect(token)).rejects.toThrow('keychain unavailable')
  const before = registry.records()[0]
  fail = false
  await ui.connect(token)
  expect(registry.records()).toHaveLength(1)
  expect(registry.records()[0]).toMatchObject({
    id: before.id,
    ledgerId: before.ledgerId,
    status: 'idle',
  })
})

it('keeps last successful sync time when the screen and plugin reopen', async () => {
  const { ui, registry, transport, keys } = setup()
  await ui.connect(token)
  const id = ui.rows.value[0].id
  ui.publish(id, { lastSync: 1000 })
  ui.publish(id, { completed: 1, total: 10 })
  expect(ui.activity.value[id].lastSync).toBe(1000)
  const reopened = new TokenUi(
    registry,
    { get: (id) => keys.get(id) ?? null, set: () => {}, remove: () => {} },
    transport
  )
  expect(reopened.activity.value[id].lastSync).toBe(1000)
})

it('keeps root revocation available for tokens issued by another participant', async () => {
  const { ui, transport } = setup()
  await ui.connect(token)
  transport.mockImplementationOnce(
    async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: 'other-issued',
              label: 'Sample shared access',
              scope: { kind: 'folder', id: 'shared', path: 'Shared' },
              issued_by_token_id: 'another-participant',
              created_at: '2025-01-01T00:00:00Z',
              revoked_at: null,
            },
          ],
        })
      )
  )
  expect((await ui.issued(ui.rows.value[0].id))[0].id).toBe('other-issued')
})

it('asks only through the note-open port and persists denial for exactly that file and connection', async () => {
  const fixture = tokenUiFixture(),
    state = new MemoryStateStore()
  const reviews = {
    executables: new ExecutableReview(state),
    attachments: new AttachmentConsent(state),
    close: () => {},
  }
  const ui = new TokenUi(
    fixture.registry,
    { get: () => 'a'.repeat(43), set: () => {}, remove: () => {} },
    async () => {
      throw new Error('No request expected')
    },
    reviews
  )
  const source = fixture.questions.value[0].source,
    target = { id: 'stable-local-image', path: 'Private/sample.png', kind: 'attachment' as const }
  const runtime = {
    sync: async () => {},
    pause: async () => {},
    disconnect: async () => {},
    apply: async () => {},
    resolve: async () => target,
    opened: async (path: string) =>
      path === 'Groups/sample.md' ? [{ source, noteId: 'stable-local-note' }] : [],
  }
  ui.bind(source.id, runtime)
  await reviews.attachments.observeNote(source, 'stable-local-note', [target.id])
  await ui.refreshReviews() // Receipt/background indexing has no question or permission.
  expect(ui.questions.value).toEqual([])
  expect(await reviews.attachments.mayUpload(source, target)).toBe(false)
  const error = new Error('Sample review storage unavailable')
  const pending = vi.spyOn(reviews.attachments, 'pending').mockRejectedValue(error)
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  try {
    await expect(ui.opened('Ordinary.md')).resolves.toBe(false)
    expect(pending).not.toHaveBeenCalled()
    expect(debug).not.toHaveBeenCalled()
    await expect(ui.opened('Groups/sample.md')).resolves.toBe(true)
    expect(debug).toHaveBeenCalledWith(expect.any(String), error)
    expect(ui.activity.value[source.id].events).toBeDefined()
    await expect(ui.opened('Groups/sample.md')).resolves.toBe(false)
    expect(await reviews.attachments.mayUpload(source, target)).toBe(false)
  } finally {
    pending.mockRestore()
    debug.mockRestore()
  }
  await expect(ui.opened('Groups/sample.md')).resolves.toBe(false)
  expect(ui.questions.value).toHaveLength(1)
  await reviews.attachments.observeNote(source, 'stable-local-note', [])
  await expect(ui.opened('Groups/sample.md')).resolves.toBe(false)
  expect(ui.questions.value).toEqual([])
  await reviews.attachments.observeNote(source, 'stable-local-note', [target.id])
  await expect(ui.opened('Groups/sample.md')).resolves.toBe(false)
  expect(ui.questions.value).toHaveLength(1)
  await ui.decide(ui.questions.value[0], false)
  await ui.opened('Groups/sample.md')
  expect(ui.questions.value).toEqual([])
  expect(await reviews.attachments.mayUpload(source, target)).toBe(false)
  expect(await new AttachmentConsent(state).mayUpload(source, target)).toBe(false)
  const other = { ...source, id: 'other-connection', address: 'https://other.example' }
  await reviews.attachments.observeNote(other, 'stable-local-note', [target.id])
  expect(await reviews.attachments.noteOpened(other, 'stable-local-note', runtime)).toHaveLength(1)
})

it('disconnects when an exchange persists progress while materialization is pending', async () => {
  const { ui, registry } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  let entered!: () => void, release!: () => void
  const waiting = new Promise<void>((resolve) => {
    entered = resolve
  })
  const materialized = new Promise<void>((resolve) => {
    release = resolve
  })
  ui.connectionChangeGuard = async () => {
    entered()
    await materialized
  }
  const departure = ui.disconnect(id)
  expect(ui.startupRetryBlocked(id)).toBe(true)
  await waiting
  expect(ui.startupRetryBlocked(id)).toBe(true)
  ui.publish(id, { lastSync: 123456 })
  registry.storage(id).saveLocalStorage('abele-sync-token-state:cursor', 'sample-next-cursor')
  registry.setStatus(id, 'syncing')
  release()
  await expect(departure).resolves.toBeUndefined()
  expect(ui.startupRetryBlocked(id)).toBe(false)
  expect(registry.records()).toEqual([])
})

it.each([
  'server',
  'space',
  'token',
  'scope kind',
  'scope id',
  'scope path',
  'ledger',
  'credential reference',
  'credential',
  'selective policy',
  'pending binding',
  'removed connection',
])('refuses departure when %s changes during materialization', async (change) => {
  const { ui, registry, data, keys } = setup()
  await ui.connect(token)
  const id = registry.records()[0].id
  ui.connectionChangeGuard = async () => {
    const document = structuredClone(data.get(TOKEN_REGISTRY_KEY)) as {
      records: ReturnType<typeof registry.records>
      selectedId: string
    }
    const record = document.records[0]
    switch (change) {
      case 'server':
        record.address = 'https://changed.example'
        break
      case 'space':
        record.spaceId = 'sample-changed-space'
        break
      case 'token':
        record.tokenId = 'sample-changed-token'
        break
      case 'scope kind':
        record.scope!.kind = 'group'
        break
      case 'scope id':
        record.scope!.id = 'sample-changed-scope'
        break
      case 'scope path':
        record.scope!.path = 'sample-folder'
        break
      case 'ledger':
        record.ledgerId = 'sample-changed-ledger'
        break
      case 'credential reference':
        record.secretReference += '-changed'
        break
      case 'credential':
        keys.set(record.secretReference, 'b'.repeat(43))
        break
      case 'selective policy':
        record.selective!.images = false
        break
      case 'pending binding':
        record.pending = {
          address: record.address,
          spaceId: record.spaceId,
          tokenId: record.tokenId,
          scope: record.scope!,
          secretReference: record.secretReference,
          ledgerId: record.ledgerId,
        }
        break
      case 'removed connection':
        document.records = []
        document.selectedId = ''
        break
    }
    data.set(TOKEN_REGISTRY_KEY, document)
  }
  await expect(ui.disconnect(id)).rejects.toThrow('Connection changed while disconnecting')
  if (change !== 'removed connection') expect(registry.records()).toHaveLength(1)
})

it.each([false, true])(
  'retires disconnected executable candidates without touching another connection (legacy=%s)',
  async (legacy) => {
    const { registry, keys, transport } = setup()
    const metadata = new MemoryStateStore()
    const reviews = {
      executables: new ExecutableReview(metadata),
      attachments: new AttachmentConsent(metadata),
      close: () => {},
    }
    const ui = new TokenUi(
      registry,
      {
        get: (id) => keys.get(id) ?? null,
        set: (id, value) => {
          keys.set(id, value)
        },
        remove: (id) => {
          keys.delete(id)
        },
      },
      transport,
      reviews
    )
    await ui.connect(token)
    await ui.connect(secondToken)
    const [first, other] = registry.records()
    const bytes = new TextEncoder().encode('// pending code'),
      sha = await sha256(bytes)
    for (const record of [first, other])
      await reviews.executables.stage({
        source: {
          id: record.id,
          address: record.address,
          spaceId: record.spaceId,
          tokenId: record.tokenId,
          scope: record.scope!,
        },
        fileId: 'sample-code',
        versionId: 'sample-version',
        path: 'Assets/sample.js',
        previousPath: null,
        operation: 'create',
        directory: false,
        receivedAt: 1000,
        mtime: 1000,
        kind: 'attachment',
        bytes,
        sha,
      })
    await ui.refreshReviews()
    expect(ui.candidates.value).toHaveLength(2)
    if (legacy) {
      registry.forget(first.id)
      await ui.refreshReviews()
    } else await ui.disconnect(first.id)
    expect((await reviews.executables.pending()).map((one) => one.source.id)).toEqual([other.id])
    expect(ui.candidates.value.map((one) => one.source.id)).toEqual([other.id])
  }
)

it('syncs surviving items without running a paused item', async () => {
  const { ui } = setup()
  vi.spyOn(ui.itemSets.store, 'get').mockReturnValue({
    items: [
      { recordId: 'paused-record', paused: true },
      { recordId: 'live-record', paused: false },
    ],
  } as never)
  vi.spyOn(ui.itemSets, 'refresh').mockResolvedValue(false)
  const sync = vi
    .spyOn(ui as unknown as { syncRecord(id: string): Promise<void> }, 'syncRecord')
    .mockResolvedValue()
  await ui.sync('sample-set')
  expect(sync.mock.calls).toEqual([['live-record']])
})

it('refuses an entirely paused item set before discovery or exchange', async () => {
  const { ui } = setup()
  vi.spyOn(ui.itemSets.store, 'get').mockReturnValue({
    items: [{ recordId: 'sample-paused-record', paused: true }],
  } as never)
  const refresh = vi.spyOn(ui.itemSets, 'refresh').mockResolvedValue(false)
  const sync = vi
    .spyOn(ui as unknown as { syncRecord(id: string): Promise<void> }, 'syncRecord')
    .mockResolvedValue()
  await expect(ui.sync('sample-set')).rejects.toThrow(/paused/i)
  expect(refresh).not.toHaveBeenCalled()
  expect(sync).not.toHaveBeenCalled()
})
