import { expect, it, vi } from 'vitest'
import { restoreBreakpoint } from '@/debugger/restoreBreakpoint'
import {
  removeForgottenBreakpoints,
  forgottenBreakpointLocations,
} from '@/debugger/restoreBreakpoint'

it.each(['discarded', 'unrelated', 'running'])(
  'reconciles an observed stop after an uncertain Pause without replaying it: %s',
  async (stop) => {
    const snapshot = {
      stop_epoch: 1,
      selected_thread_id: 1,
      threads: [] as {
        thread_id: number
        stop: { reason: string; hit_breakpoint_ids: string[] }
      }[],
    }
    const session = { status: 'running' }
    const command = vi.fn(async () => {
      if (stop !== 'running') {
        session.status = 'paused'
        snapshot.stop_epoch++
        snapshot.threads = [
          {
            thread_id: 1,
            stop: {
              reason: 'breakpoint',
              hit_breakpoint_ids: [stop === 'discarded' ? 'sample-point' : 'sample-other'],
            },
          },
        ]
      }
      return { outcome: 'outcome_unknown', dispatch: 'possible', code: 'stale_state' }
    })
    const removePoint = vi.fn(async () => {})
    const work = removeForgottenBreakpoints(
      undefined,
      {
        controller: {
          current: true,
          snapshot,
          session,
          command,
          knownBreakpoints: () => [{ id: 'sample-point', file: 'sample.ts', requestedLine: 4 }],
        },
        trace: {
          points: [],
          refreshPoints: vi.fn(async () => {}),
          isRecordStop: () => false,
          toBreakpoint: vi.fn(async () => {}),
          removePoint,
        },
      } as never,
      [{ file: 'sample.ts', requestedLine: 4 }]
    )
    if (stop === 'running') {
      await expect(work).rejects.toThrow()
      expect(removePoint).not.toHaveBeenCalled()
    } else {
      await work
      expect(removePoint).toHaveBeenCalledExactlyOnceWith('sample-point')
    }
    expect(command.mock.calls).toEqual(
      stop === 'discarded' ? [['pause'], ['continue']] : [['pause']]
    )
  }
)

it('holds restored ordinary breakpoints before removal even without a trace session', async () => {
  const session = { status: 'running' }
  const snapshot = {
    stop_epoch: 1,
    selected_thread_id: 1,
    threads: [] as { thread_id: number; stop: { reason: string } }[],
  }
  const command = vi.fn(async (action: string) => {
    session.status = action === 'pause' ? 'paused' : 'running'
    if (action === 'pause') {
      ++snapshot.stop_epoch
      snapshot.threads = [{ thread_id: 1, stop: { reason: 'pause' } }]
    }
    return { outcome: 'completed' }
  })
  const removeBreakpoint = vi.fn(async () => {
    expect(session.status).toBe('paused')
    return { outcome: 'completed' }
  })
  await removeForgottenBreakpoints(
    undefined,
    {
      controller: {
        current: true,
        session,
        snapshot,
        command,
        removeBreakpoint,
        knownBreakpoints: () => [{ id: 'sample-point', file: 'sample.ts', requestedLine: 4 }],
      },
    } as never,
    [{ file: 'sample.ts', requestedLine: 4 }]
  )
  expect(command.mock.calls).toEqual([['pause'], ['continue']])
  expect(removeBreakpoint).toHaveBeenCalledOnce()
})

it.each([
  { live: false, late: false },
  { live: false, late: true },
  { live: true, late: false },
  { live: true, late: true },
])('releases an empty-ID discarded stop only without a live point (%j)', async ({ live, late }) => {
  const discarded = { breakpoint_id: 'sample-removed' }
  const survivor = { breakpoint_id: 'sample-live' }
  const snapshot = {
    stop_epoch: 7,
    breakpoint_revision: 1,
    selected_thread_id: 1,
    threads: [{ thread_id: 1, stop: { reason: 'breakpoint', hit_breakpoint_ids: [] } }],
    breakpoints: live ? [discarded, survivor] : [discarded],
  }
  const command = vi.fn(async () => ({ outcome: 'completed' }))
  const controller = {
    current: true,
    session: { status: 'paused' },
    snapshot,
    command,
    knownBreakpoints: () => [
      { id: 'sample-removed', file: 'sample.ts', requestedLine: 5 },
      ...(live ? [{ id: 'sample-live', file: 'sample.ts', requestedLine: 8 }] : []),
    ],
    removeBreakpoint: vi.fn(async () => {
      snapshot.breakpoints = live ? [survivor] : []
      snapshot.breakpoint_revision++
      if (late) snapshot.stop_epoch++
      return { outcome: 'completed' }
    }),
  }
  await removeForgottenBreakpoints(undefined, { controller } as never, [
    { file: 'sample.ts', requestedLine: 5 },
  ])
  expect(command.mock.calls).toEqual(live ? [] : [['continue']])
})

it('does not release an empty-ID stop after an intervening user point was added and removed', async () => {
  const snapshot = {
    stop_epoch: 7,
    breakpoint_revision: 1,
    selected_thread_id: 1,
    threads: [{ thread_id: 1, stop: { reason: 'breakpoint', hit_breakpoint_ids: [] } }],
    breakpoints: [{ breakpoint_id: 'sample-removed' }],
  }
  const command = vi.fn(async () => ({ outcome: 'completed' }))
  const controller = {
    current: true,
    session: { status: 'paused' },
    snapshot,
    command,
    knownBreakpoints: () => [{ id: 'sample-removed', file: 'sample.ts', requestedLine: 5 }],
    removeBreakpoint: vi.fn(async () => {
      // Another controller adds a user point, stops on it, then removes it.
      snapshot.breakpoint_revision += 2
      snapshot.stop_epoch++
      snapshot.breakpoints = []
      snapshot.breakpoint_revision++ // Our discarded-point removal also completes.
      return { outcome: 'completed' }
    }),
  }
  await removeForgottenBreakpoints(undefined, { controller } as never, [
    { file: 'sample.ts', requestedLine: 5 },
  ])
  expect(command).not.toHaveBeenCalled()
})

it.each([false, true])(
  'releases a late discarded breakpoint stop only when all hits belong to it (mixed: %s)',
  async (mixed) => {
    const snapshot = {
      stop_epoch: 7,
      selected_thread_id: 1,
      threads: [
        { thread_id: 1, stop: { reason: 'breakpoint', hit_breakpoint_ids: ['sample-removed'] } },
      ],
    }
    const command = vi.fn(async () => ({ outcome: 'completed' }))
    const controller = {
      current: true,
      session: { status: 'paused' },
      snapshot,
      command,
      knownBreakpoints: () => [{ id: 'sample-removed', file: 'sample.ts', requestedLine: 5 }],
      removeBreakpoint: vi.fn(async () => {
        // A capture's delayed resume/next hit arrives while removal is in flight.
        snapshot.stop_epoch++
        if (mixed) snapshot.threads[0].stop.hit_breakpoint_ids.push('sample-other')
        return { outcome: 'completed' }
      }),
    }
    await removeForgottenBreakpoints(undefined, { controller } as never, [
      { file: 'sample.ts', requestedLine: 5 },
    ])
    expect(command.mock.calls).toEqual(mixed ? [] : [['continue']])
  }
)

it.each([false, true])(
  'discards recording before waiting for a stable stop (mixed: %s)',
  async (mixed) => {
    vi.useFakeTimers()
    const session = { status: 'paused' }
    const snapshot = {
      stop_epoch: 4,
      selected_thread_id: 1,
      threads: [
        { thread_id: 1, stop: { reason: 'breakpoint', hit_breakpoint_ids: ['sample-restored'] } },
      ],
    }
    let recording = true
    const points = [{ breakpoint_id: 'sample-restored' }]
    const toBreakpoint = vi.fn(async () => {
      recording = false
      points.length = 0
      // A capture already in flight can still resume after its registration is removed.
      window.setTimeout(() => {
        session.status = 'running'
        window.setTimeout(() => {
          session.status = 'paused'
          snapshot.stop_epoch++
          if (mixed) snapshot.threads[0].stop.hit_breakpoint_ids.push('sample-other')
        }, 20)
      }, 20)
    })
    const removePoint = vi.fn(async () => {
      expect(recording).toBe(false)
      expect(session.status).toBe('paused')
      expect(snapshot.stop_epoch).toBe(5)
    })
    const command = vi.fn(async () => ({ outcome: 'completed' }))
    const result = removeForgottenBreakpoints(
      undefined,
      {
        controller: {
          current: true,
          session,
          snapshot,
          command,
          knownBreakpoints: () => [{ id: 'sample-restored', file: 'sample.ts', requestedLine: 4 }],
        },
        trace: {
          points,
          refreshPoints: vi.fn(async () => {}),
          isRecordStop: () => recording && session.status === 'paused',
          toBreakpoint,
          removePoint,
        },
      } as never,
      [{ file: 'sample.ts', requestedLine: 4 }]
    )
    const settled = result.catch((error: unknown) => error)
    try {
      await vi.runAllTimersAsync()
      expect(await settled).toBeUndefined()
      expect(toBreakpoint).toHaveBeenCalledExactlyOnceWith('sample-restored')
      expect(removePoint).toHaveBeenCalledExactlyOnceWith('sample-restored')
      expect(command.mock.calls).toEqual(mixed ? [['pause']] : [['pause'], ['continue']])
    } finally {
      vi.useRealTimers()
    }
  }
)

it('does not remove breakpoints or resume when recording removal is unconfirmed', async () => {
  const removePoint = vi.fn()
  const command = vi.fn()
  await expect(
    removeForgottenBreakpoints(
      undefined,
      {
        controller: {
          current: true,
          session: { status: 'running' },
          snapshot: { debug_session_id: 'sample-session', incarnation: 'sample-incarnation' },
          command,
          knownBreakpoints: () => [{ id: 'sample-record', file: 'sample.ts', requestedLine: 4 }],
        },
        trace: {
          points: [{ breakpoint_id: 'sample-record' }],
          refreshPoints: vi.fn(async () => {}),
          toBreakpoint: vi.fn(async () => {}),
          isRecordStop: () => false,
          removePoint,
        },
      } as never,
      [{ file: 'sample.ts', requestedLine: 4 }]
    )
  ).rejects.toThrow()
  expect(removePoint).not.toHaveBeenCalled()
  expect(command).not.toHaveBeenCalled()
})

it('holds restored points even before their recording metadata reaches the local cache', async () => {
  const session = { status: 'running' }
  const snapshot = { stop_epoch: 1, selected_thread_id: 1, threads: [] as any[] }
  const command = vi.fn(async (action: string) => {
    session.status = action === 'pause' ? 'paused' : 'running'
    if (action === 'pause') snapshot.threads = [{ thread_id: 1, stop: { reason: 'pause' } }]
    return { outcome: 'completed' }
  })
  const removeBreakpoint = vi.fn(async (_id: string) => ({ outcome: 'completed' }))
  const removePoint = vi.fn(async (id: string) => {
    await removeBreakpoint(id)
  })
  await removeForgottenBreakpoints(
    undefined,
    {
      controller: {
        current: true,
        session,
        snapshot,
        command,
        removeBreakpoint,
        knownBreakpoints: () => [{ id: 'sample-restored', file: 'sample.ts', requestedLine: 4 }],
      },
      trace: {
        points: [],
        refreshPoints: vi.fn(async () => {}),
        toBreakpoint: vi.fn(async () => {}),
        isRecordStop: () => false,
        removePoint,
      },
    } as never,
    [{ file: 'sample.ts', requestedLine: 4 }]
  )
  expect(command.mock.calls.map(([action]) => action)).toEqual(['pause', 'continue'])
  expect(removeBreakpoint).toHaveBeenCalledExactlyOnceWith('sample-restored')
  expect(removePoint).toHaveBeenCalledExactlyOnceWith('sample-restored')
})
it.each(['pending', 'rejected', 'outcome_unknown'])(
  'does not resume when forgotten breakpoint removal is %s',
  async (outcome) => {
    const command = vi.fn()
    const controller = {
      current: true,
      session: { status: 'paused' },
      command,
      snapshot: {
        stop_epoch: 7,
        selected_thread_id: 1,
        threads: [
          { thread_id: 1, stop: { reason: 'breakpoint', hit_breakpoint_ids: ['sample-new'] } },
        ],
      },
      knownBreakpoints: () => [{ id: 'sample-new', file: 'sample.ts', requestedLine: 5 }],
      removeBreakpoint: vi.fn(async () => ({ outcome })),
    }
    await expect(
      removeForgottenBreakpoints(undefined, { controller } as never, [
        { file: 'sample.ts', requestedLine: 5 },
      ])
    ).rejects.toThrow()
    expect(command).not.toHaveBeenCalled()
  }
)
it.each([false, true])(
  'resumes a restored forgotten stop only when every hit was removed (mixed: %s)',
  async (mixed) => {
    const session = { status: 'paused' }
    const removePoint = vi.fn(async () => {})
    const command = vi.fn(async () => {
      session.status = 'running'
    })
    const next = {
      controller: {
        current: true,
        session,
        command,
        snapshot: {
          stop_epoch: 7,
          selected_thread_id: 1,
          threads: [
            {
              thread_id: 1,
              stop: {
                reason: 'breakpoint',
                hit_breakpoint_ids: mixed ? ['sample-new', 'sample-other'] : ['sample-new'],
              },
            },
          ],
        },
        knownBreakpoints: () => [{ id: 'sample-new', file: 'sample.ts', requestedLine: 5 }],
        removeBreakpoint: removePoint,
      },
      // The node restored the breakpoint before its record metadata, so it is a plain stop.
      trace: {
        points: [],
        refreshPoints: vi.fn(async () => {}),
        toBreakpoint: vi.fn(async () => {}),
        isRecordStop: () => false,
        removePoint,
      },
    }
    await removeForgottenBreakpoints(undefined, next as never, [
      { file: 'sample.ts', requestedLine: 5 },
    ])
    expect(command.mock.calls).toEqual(mixed ? [] : [['continue']])
  }
)
it.each([
  { changedStop: false, lateStop: false },
  { changedStop: true, lateStop: false },
  { changedStop: false, lateStop: true },
])(
  'holds a running record session steady and resumes only its own settled pause (%j)',
  async ({ changedStop, lateStop }) => {
    const session = { status: 'running' }
    const snapshot = {
      stop_epoch: 4,
      selected_thread_id: 1,
      threads: [{ thread_id: 1, stop: { reason: 'pause' } }],
    }
    const command = vi.fn(async (action: string) => {
      if (action === 'pause') {
        const stopped = () => {
          session.status = 'paused'
          snapshot.stop_epoch++
        }
        if (lateStop) window.setTimeout(stopped, 20)
        else stopped()
      } else session.status = 'running'
      return { outcome: 'completed' }
    })
    const removePoint = vi.fn(async () => {
      expect(session.status).toBe('paused')
      if (changedStop) snapshot.stop_epoch++
    })
    const next = {
      controller: {
        current: true,
        session,
        snapshot,
        command,
        knownBreakpoints: () => [{ id: 'sample-new', file: 'sample.ts', requestedLine: 5 }],
      },
      trace: {
        points: [{ breakpoint_id: 'sample-new' }],
        refreshPoints: vi.fn(async () => {}),
        toBreakpoint: vi.fn(async () => {
          next.trace.points = []
        }),
        isRecordStop: () => false,
        removePoint,
      },
    }
    await removeForgottenBreakpoints(undefined, next as never, [
      { file: 'sample.ts', requestedLine: 5 },
    ])
    expect(command.mock.calls.map(([action]) => action)).toEqual(
      changedStop ? ['pause'] : ['pause', 'continue']
    )
    expect(removePoint).toHaveBeenCalledExactlyOnceWith('sample-new')
  }
)
it('captures removed locations before a chat binding is reused for the new session', async () => {
  let known = [{ id: 'sample-old', file: 'src/sample.ts', requestedLine: 5 }]
  const removeBreakpoint = vi.fn(async () => {})
  const binding = {
    forgottenBreakpoints: new Set(['sample-old']),
    controller: {
      knownBreakpoints: () => known,
      removeBreakpoint,
    },
  }
  const removed = forgottenBreakpointLocations(binding as never)
  known = [{ id: 'sample-new', file: 'src/sample.ts', requestedLine: 5 }]
  await removeForgottenBreakpoints(binding as never, binding as never, removed)
  expect(removeBreakpoint).toHaveBeenCalledExactlyOnceWith('sample-new')
})
it('removes points forgotten while detached from a node-restored session before carrying intent', async () => {
  const removeBreakpoint = vi.fn(async () => {})
  const previous = {
    forgottenBreakpoints: new Set(['sample-old']),
    controller: {
      knownBreakpoints: () => [{ id: 'sample-old', file: 'src/sample.ts', requestedLine: 5 }],
    },
  }
  const next = {
    controller: {
      knownBreakpoints: () => [
        { id: 'sample-new', file: 'src/sample.ts', requestedLine: 5 },
        { id: 'sample-other', file: 'src/sample.ts', requestedLine: 8 },
      ],
      removeBreakpoint,
    },
  }
  await removeForgottenBreakpoints(previous as never, next as never)
  expect(removeBreakpoint).toHaveBeenCalledExactlyOnceWith('sample-new')
})
it('reuses a point restored by the node instead of duplicating it, and preserves disabled intent', async () => {
  const setBreakpoint = vi.fn(async () => {})
  const controller = {
    snapshot: {
      breakpoints: [
        { breakpoint_id: 'sample-existing', source_id: 'sample-source', line: 5, enabled: true },
      ],
    },
    setBreakpoint,
  }
  const point = { requestedLine: 5, enabled: true }
  await restoreBreakpoint(controller as never, 'sample-source', point)
  expect(setBreakpoint).not.toHaveBeenCalled()
  await restoreBreakpoint(controller as never, 'sample-source', { ...point, enabled: false })
  expect(setBreakpoint).toHaveBeenCalledWith('sample-existing', 'sample-source', 5, undefined, {
    enabled: false,
    hit_condition: undefined,
    log_message: undefined,
  })
})
