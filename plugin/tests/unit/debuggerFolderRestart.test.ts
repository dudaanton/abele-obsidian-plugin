import { afterEach, expect, it, vi } from 'vitest'
import { ref, nextTick } from 'vue'
import { debuggerSnapshot } from '../fixtures/debugger'
import type { FolderDebugOwner } from '@/debugger/owner'

const f = vi.hoisted(() => ({
  binding: vi.fn(),
  select: vi.fn(),
  reveal: vi.fn(async () => {}),
  register: vi.fn(),
  sources: vi.fn(async () => {}),
  discover: vi.fn(async () => {}),
  restore: vi.fn(async () => {}),
  owner: vi.fn(),
  active: { value: null as unknown },
  selection: vi.fn(),
}))
vi.mock('@/debugger/DebuggerService', () => ({
  DebuggerService: {
    instance: {
      binding: f.binding,
      select: f.select,
      discover: f.discover,
      restoreSelection: f.restore,
      active: f.active,
      owner: f.owner,
      selectionState: f.selection,
    },
  },
}))
vi.mock('@/views/revealSidebarView', () => ({ revealSidebarView: f.reveal }))
vi.mock('@/stores/GlobalStore', () => ({
  GlobalStore: { getInstance: () => ({ app: { workspace: {} } }) },
}))
vi.mock('@/debugger/startProgram', async (original) => {
  const real = await original<typeof import('@/debugger/startProgram')>()
  return { ...real, registerSources: f.register, openSources: f.sources }
})
import { DebugView, showSession } from '@/debugger/register'

afterEach(() => vi.clearAllMocks())
it('restarts when the adapter disconnects between status and the current observation', async () => {
  const { context, binding, request } = fixture('connection-lost')
  await showSession(context, 'sample-ended')
  const lost = binding.controller.snapshot
  vi.mocked(context.connection.client.debugger.status).mockResolvedValueOnce({
    snapshot: { ...lost, lifecycle: 'active', execution: 'running' },
  } as never)
  binding.controller.current = false
  binding.controller.session.status = 'lost'
  await binding.rerun!()
  expect(request).toHaveBeenCalledExactlyOnceWith('debugger.v1.restart', {
    operation_id: expect.any(String),
    debug_session_id: 'sample-ended',
  })
  expect(binding.controller.command).not.toHaveBeenCalled()
  expect(binding.open).toHaveBeenLastCalledWith('sample-second')
})

it('does not let a stale leaf state replace the session just explicitly selected', async () => {
  const { binding } = fixture('detached')
  f.active.value = binding
  f.restore.mockImplementationOnce(async () => {
    f.active.value = null
  })
  const view = new DebugView({} as never)
  await view.setState({ sessionId: 'sample-old-session' }, {} as never)
  expect(f.restore).not.toHaveBeenCalled()
  expect(f.active.value).toBe(binding)
})

it('keeps saved view identity when plugin teardown clears the shared service', () => {
  const saved = { sessionId: 'sample-debug', sessions: ['sample-debug'], target: {}, sources: [] }
  f.selection.mockReturnValueOnce(saved).mockReturnValue(undefined)
  const view = new DebugView({} as never)
  expect(view.getState()).toEqual(saved)
  expect(view.getState()).toEqual(saved)
})
it('clears saved selection when switching to a folder with no debug session', () => {
  const saved = { sessionId: 'sample-debug' }
  f.selection.mockReturnValueOnce(saved).mockReturnValue({})
  const view = new DebugView({} as never)
  expect(view.getState()).toEqual(saved)
  expect(view.getState()).toEqual({})
})

function fixture(lifecycle: 'terminated' | 'detached' | 'failed' | 'connection-lost') {
  const snapshots = new Map(
    ['sample-ended', 'sample-second', 'sample-third'].map((id, index) => [
      id,
      debuggerSnapshot({
        debug_session_id: id,
        incarnation: `sample-incarnation-${index}`,
        lifecycle,
        execution: 'unknown',
      }),
    ])
  )
  const controller = {
    session: { status: 'exited' },
    snapshot: snapshots.get('sample-ended')!,
    current: true,
    observe: vi.fn(),
    command: vi.fn(async () => {}),
    setBreakpoint: vi.fn(async () => {}),
  }
  const binding = {
    revision: ref(0),
    controller,
    open: vi.fn(async (id: string) => {
      controller.snapshot = snapshots.get(id)!
    }),
    rerun: undefined as undefined | (() => Promise<unknown>),
    reattach: undefined as undefined | (() => Promise<unknown>),
    retainedBreakpoints: [] as { file: string; requestedLine: number; condition?: string }[],
  }
  f.binding.mockReturnValue(binding)
  f.register.mockImplementation(async (_owner, result) => snapshots.get(result.debug_session_id))
  const request = vi.fn(
    async (_method: string, params: { operation_id: string; debug_session_id: string }) => ({
      debug_session_id:
        params.debug_session_id === 'sample-ended' ? 'sample-second' : 'sample-third',
      sources: [{ source_id: 'sample-source', path: 'sample.cjs' }],
    })
  )
  const context = {
    kind: 'folder-debug',
    target: {
      registrationId: 'sample-registration',
      nodeId: 'sample-node',
      projectId: 'sample-project',
      kind: 'workspace',
      id: 'sample-workspace',
    },
    connection: {
      client: {
        request,
        debugger: {
          status: vi.fn(async (id: string) => ({ snapshot: snapshots.get(id)! })),
          current: vi.fn((id: string) => ({
            observation: 'current',
            snapshot: snapshots.get(id)!,
          })),
        },
      },
    },
  } as unknown as FolderDebugOwner
  return { context, binding, request }
}

it('carries retained points through an explicit re-attach using the node recipe', async () => {
  const { context, binding } = fixture('detached')
  binding.controller.snapshot.target.process_ownership = 'external'
  binding.retainedBreakpoints = [{ file: 'sample.cjs', requestedLine: 5, condition: 'count > 2' }]
  await showSession(context, 'sample-ended')
  await binding.reattach!()
  expect(binding.controller.setBreakpoint).toHaveBeenCalledWith(
    expect.any(String),
    'sample-source',
    5,
    'count > 2'
  )
})

it('restores record point metadata when reattaching a restarted program', async () => {
  const { context, binding } = fixture('detached')
  binding.controller.snapshot.target.process_ownership = 'external'
  binding.retainedBreakpoints = [
    {
      id: 'sample-point',
      file: 'sample.cjs',
      requestedLine: 5,
      condition: 'count > 2',
      enabled: false,
      hit_condition: '2',
    } as never,
  ]
  const savePoint = vi.fn(async () => {})
  Object.assign(binding, {
    trace: {
      points: [{ breakpoint_id: 'sample-point', take: ['count'], note: 'Sample' }],
      savePoint,
    },
  })
  await showSession(context, 'sample-ended')
  await binding.reattach!()
  expect(savePoint).toHaveBeenCalledWith('sample-source', 5, {
    take: ['count'],
    when: 'count > 2',
    note: 'Sample',
    enabled: false,
    hitCondition: '2',
  })
  expect(binding.controller.setBreakpoint).not.toHaveBeenCalled()
})

it('shows the restarted session when one of its record points is refused', async () => {
  const { context, binding, request } = fixture('detached')
  binding.retainedBreakpoints = [
    { id: 'sample-point', file: 'sample.cjs', requestedLine: 5 } as never,
    { file: 'sample.cjs', requestedLine: 9 },
  ]
  const fail = vi.fn()
  Object.assign(binding, {
    fail,
    trace: {
      points: [{ breakpoint_id: 'sample-point', take: ['count'] }],
      savePoint: vi.fn(async () => {
        throw new Error('request_timeout')
      }),
    },
  })
  await showSession(context, 'sample-ended')
  f.select.mockClear()
  await binding.rerun!()
  expect(f.select).toHaveBeenCalledOnce()
  expect(binding.open).toHaveBeenLastCalledWith('sample-second')
  expect(binding.controller.setBreakpoint).toHaveBeenCalledWith(
    expect.any(String),
    'sample-source',
    9,
    undefined
  )
  expect(fail.mock.calls[0][0].message).toContain('sample.cjs:5')
  expect(request).toHaveBeenCalledOnce()
})

it('shows the restarted session when its sources cannot be read', async () => {
  const { context, binding } = fixture('detached')
  const fail = vi.fn()
  Object.assign(binding, { fail })
  await showSession(context, 'sample-ended')
  f.select.mockClear()
  f.register.mockRejectedValueOnce(new Error('request_timeout'))
  await binding.rerun!()
  expect(f.select).toHaveBeenCalledOnce()
  expect(fail).toHaveBeenCalledOnce()
})

it('waits for the restarted process to stop before restoring its record points', async () => {
  const { context, binding } = fixture('detached')
  binding.retainedBreakpoints = [
    { id: 'sample-point', file: 'sample.cjs', requestedLine: 5 } as never,
  ]
  const revision = ref(0)
  const session = { status: 'running' }
  Object.assign(binding, { revision })
  Object.assign(binding.controller, { session })
  const savePoint = vi.fn(async () => {})
  Object.assign(binding, {
    trace: { points: [{ breakpoint_id: 'sample-point', take: ['count'] }], savePoint },
  })
  await showSession(context, 'sample-ended')
  f.select.mockClear()
  const restarting = binding.rerun!()
  await vi.waitFor(() => expect(binding.open).toHaveBeenCalledWith('sample-second'))
  await nextTick()
  expect(savePoint).not.toHaveBeenCalled()
  expect(f.select).not.toHaveBeenCalled()
  session.status = 'paused'
  ++revision.value
  await restarting
  expect(savePoint).toHaveBeenCalledExactlyOnceWith('sample-source', 5, { take: ['count'] })
  expect(f.select).toHaveBeenCalledOnce()
})

it.each(['owned', 'external'] as const)(
  'restores explicit controls for a retained %s session without restarting it',
  async (ownership) => {
    const { context, binding, request } = fixture('detached')
    binding.controller.snapshot.target.process_ownership = ownership
    f.active.value = binding
    f.owner.mockReturnValue(context)
    const view = new DebugView({} as never)
    await view.setState({}, {} as never)
    expect(ownership === 'owned' ? binding.rerun : binding.reattach).toBeTypeOf('function')
    expect(request).not.toHaveBeenCalled()
  }
)

it.each(['terminated', 'detached', 'failed', 'connection-lost'] as const)(
  'restarts a %s folder session through the retained node recipe, then uses the new session',
  async (lifecycle) => {
    const { context, binding, request } = fixture(lifecycle)
    await showSession(context, 'sample-ended')
    await binding.rerun!()
    expect(request).toHaveBeenCalledExactlyOnceWith('debugger.v1.restart', {
      operation_id: expect.any(String),
      debug_session_id: 'sample-ended',
    })
    expect(binding.open).toHaveBeenLastCalledWith('sample-second')
    expect(f.sources).toHaveBeenLastCalledWith(
      context,
      expect.objectContaining({ debug_session_id: 'sample-second' }),
      'sample-incarnation-1',
      context.target
    )
    // A terminal observation from the node is retained, never turned into an automatic relaunch.
    expect(binding.controller.snapshot.lifecycle).toBe(lifecycle)
    expect(binding.controller.command).not.toHaveBeenCalled()
    await binding.rerun!()
    expect(request).toHaveBeenLastCalledWith('debugger.v1.restart', {
      operation_id: expect.any(String),
      debug_session_id: 'sample-second',
    })
    expect(request.mock.calls[0][1].operation_id).not.toBe(request.mock.calls[1][1].operation_id)
    expect(binding.open).toHaveBeenLastCalledWith('sample-third')
    expect(request).toHaveBeenCalledTimes(2)
  }
)
