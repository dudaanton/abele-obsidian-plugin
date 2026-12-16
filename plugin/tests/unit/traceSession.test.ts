import { describe, expect, it, vi } from 'vitest'
import { TraceSession, type TraceBreakpoints } from '@/debugger/trace/TraceSession'
import { TraceRpc } from '@/debugger/trace/wire'
import type { DebuggerSnapshot } from '@abele/node-protocol'
it('does not read an empty run discarded when its final record point is removed', async () => {
  const node = fakeNode()
  const trace = new TraceSession(node.rpc, fakeDebugger(), () => {})
  vi.spyOn(node.rpc, 'runs').mockResolvedValue({
    folder: '/sample/runs',
    chosen: true,
    runs: [
      {
        id: 'sample-empty',
        name: 'Empty',
        debug_session_id: 'sample-debug',
        started_at: '2026-01-02T03:04:05.000Z',
        state: 'recording',
        steps: 0,
        bytes: 0,
      },
    ],
  })
  const read = vi.spyOn(node.rpc, 'run').mockRejectedValue(new Error('trace_run_not_found'))
  vi.spyOn(node.rpc, 'status')
    .mockResolvedValueOnce({
      folder: '/sample/runs',
      chosen: true,
      recording: { run_id: 'sample-empty', steps: 0, started_at: '2026-01-02T03:04:05.000Z' },
    })
    .mockResolvedValue({ folder: '/sample/runs', chosen: true, recording: null })
  const ended = vi.fn()
  trace.onRunEnded(ended)
  try {
    await trace.refresh()
    await trace.refresh()
    expect(read).not.toHaveBeenCalled()
    expect(trace.summaries()).toEqual([])
    expect(ended).not.toHaveBeenCalled()
  } finally {
    trace.dispose()
  }
})
it('still reports a missing run with recorded evidence', async () => {
  const node = fakeNode()
  const trace = new TraceSession(node.rpc, fakeDebugger(), () => {})
  vi.spyOn(node.rpc, 'run').mockRejectedValue(new Error('trace_run_not_found'))
  try {
    await expect(trace.refresh()).rejects.toThrow('trace_run_not_found')
  } finally {
    trace.dispose()
  }
})
it('keeps record metadata if breakpoint removal returned without executing', async () => {
  const node = fakeNode(),
    debug = fakeDebugger([{ id: 'sample-record', line: 4 }])
  const trace = new TraceSession(node.rpc, debug, () => {})
  trace.points = [{ breakpoint_id: 'sample-record', take: ['value'] }]
  vi.mocked(debug.removeBreakpoint).mockResolvedValue(undefined)
  try {
    await expect(trace.removePoint('sample-record')).rejects.toThrow()
    expect(trace.points).toEqual([{ breakpoint_id: 'sample-record', take: ['value'] }])
  } finally {
    trace.dispose()
  }
})
it.each(['progress', 'same', 'uncertain', 'dispatched', 'other-points', 'replacement'])(
  'reconciles a removed record point only on proven state-fence progress: %s',
  async (kind) => {
    const node = fakeNode(),
      debug = fakeDebugger([{ id: 'sample-record', line: 4 }])
    Object.assign(debug.snapshot!, {
      incarnation: 'sample-incarnation',
      lifecycle: 'active',
      state_revision: 1,
      breakpoint_revision: 1,
      target: { project_id: 'sample-project', target_id: 'sample-target' },
    })
    const remove = vi.mocked(debug.removeBreakpoint)
    remove.mockImplementationOnce(async () => {
      const next = {
        ...debug.snapshot!,
        state_revision: kind === 'same' ? 1 : 2,
        ...(kind === 'other-points' ? { breakpoint_revision: 2 } : {}),
        ...(kind === 'replacement' ? { incarnation: 'sample-other' } : {}),
      }
      Object.assign(debug, { snapshot: next })
      return {
        outcome: kind === 'uncertain' ? 'outcome_unknown' : 'rejected',
        dispatch: kind === 'dispatched' ? 'dispatched' : 'not_dispatched',
        code: 'stale_state',
        snapshot: next,
      }
    })
    const trace = new TraceSession(node.rpc, debug, () => {})
    trace.points = [{ breakpoint_id: 'sample-record', take: ['sample'] }]
    try {
      if (kind === 'progress') {
        await trace.removePoint('sample-record')
        expect(remove).toHaveBeenCalledTimes(2)
        expect(trace.points).toEqual([])
      } else {
        await expect(trace.removePoint('sample-record')).rejects.toThrow()
        expect(remove).toHaveBeenCalledOnce()
        expect(trace.points).toHaveLength(1)
      }
    } finally {
      trace.dispose()
    }
  }
)
it.each(['detached', 'terminated', 'failed'] as const)(
  'removes an ended %s record point through local intent only',
  async (lifecycle) => {
    const node = fakeNode()
    const debug = fakeDebugger()
    debug.snapshot!.lifecycle = lifecycle
    const forget = vi.fn()
    const trace = new TraceSession(node.rpc, debug, () => {}, forget)
    try {
      trace.points = [{ breakpoint_id: 'sample-record', take: ['value'] }]
      await trace.removePoint('sample-record')
      expect(forget).toHaveBeenCalledExactlyOnceWith('sample-record')
      expect(debug.removeBreakpoint).not.toHaveBeenCalled()
      expect(trace.points).toEqual([])
    } finally {
      trace.dispose()
    }
  }
)

it('refuses to confirm removal when the owning node still lists the record point', async () => {
  const node = fakeNode()
  const debug = fakeDebugger([{ id: 'sample-point', line: 4 }])
  const trace = new TraceSession(node.rpc, debug, () => {})
  try {
    await trace.savePoint('sample-source', 4, { take: ['sample'] })
    vi.spyOn(node.rpc, 'setPoints').mockResolvedValue([...trace.points])
    await expect(trace.removePoint('sample-point')).rejects.toThrow('could not be confirmed')
    expect(trace.points.map((point) => point.breakpoint_id)).toContain('sample-point')
  } finally {
    trace.dispose()
  }
})

it('does not restore a removed point from a refresh already in flight', async () => {
  const node = fakeNode()
  const debug = fakeDebugger([{ id: 'sample-point', line: 4 }])
  const trace = new TraceSession(node.rpc, debug, () => {})
  try {
    await trace.savePoint('sample-source', 4, { take: ['sample'] })
    const oldPoints = [...trace.points]
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(node.rpc, 'points').mockImplementationOnce(async () => {
      await held
      return oldPoints
    })
    const reading = trace.refresh()
    const removing = trace.removePoint('sample-point')
    await vi.waitFor(() => expect(trace.points).toEqual([]))
    release()
    await Promise.all([reading, removing])
    expect(trace.points).toEqual([])
    expect(await node.rpc.points('sample-debug')).toEqual([])
  } finally {
    trace.dispose()
  }
})

it('opens a new completed run even when recording began and ended between reads', async () => {
  const node = fakeNode()
  const debug = fakeDebugger()
  const run = {
    id: 'sample-fast-run',
    name: 'Sample fast run',
    debug_session_id: 'sample-debug',
    started_at: '2026-01-02T03:04:05.000Z',
    state: 'done',
    steps: 3,
    bytes: 10,
  }
  let completed = false
  vi.spyOn(node.rpc, 'status').mockResolvedValue({
    folder: '/sample/runs',
    chosen: true,
    recording: null,
  })
  vi.spyOn(node.rpc, 'runs').mockImplementation(
    async () => ({ folder: '/sample/runs', chosen: true, runs: completed ? [run] : [] }) as never
  )
  const trace = new TraceSession(node.rpc, debug, () => {})
  const ended = vi.fn()
  trace.onRunEnded(ended)
  try {
    await trace.refresh()
    completed = true
    await trace.refresh()
    expect(ended).toHaveBeenCalledExactlyOnceWith('sample-fast-run')
    await trace.refresh()
    expect(ended).toHaveBeenCalledTimes(1)
  } finally {
    trace.dispose()
  }
})

it('does not reopen historical completed runs when attaching to a session', async () => {
  const node = fakeNode()
  vi.spyOn(node.rpc, 'runs').mockResolvedValue({
    folder: '/sample/runs',
    chosen: true,
    runs: [
      {
        id: 'sample-history',
        name: 'Historical sample',
        debug_session_id: 'sample-debug',
        started_at: '2026-01-02T03:04:05.000Z',
        state: 'done',
        steps: 3,
        bytes: 10,
      },
    ],
  })
  const trace = new TraceSession(node.rpc, fakeDebugger(), () => {})
  const ended = vi.fn()
  trace.onRunEnded(ended)
  try {
    await trace.refresh()
    await trace.refresh()
    expect(ended).not.toHaveBeenCalled()
  } finally {
    trace.dispose()
  }
})

it('emits completion once when the run summary follows the stopped recording status', async () => {
  const node = fakeNode()
  const trace = new TraceSession(node.rpc, fakeDebugger(), () => {})
  const ended = vi.fn()
  trace.onRunEnded(ended)
  const status = {
    folder: '/sample/runs',
    chosen: true,
    recording: { run_id: 'run-1', steps: 3, started_at: '2026-01-02T03:04:05.000Z' },
  }
  vi.spyOn(node.rpc, 'status')
    .mockResolvedValueOnce(status)
    .mockResolvedValue({ ...status, recording: null })
  try {
    await trace.refresh()
    await trace.refresh()
    expect(ended).toHaveBeenCalledExactlyOnceWith('run-1')
    const page = await node.rpc.runs('sample-project')
    vi.spyOn(node.rpc, 'runs').mockResolvedValue({
      ...page,
      runs: page.runs.map((run) => ({ ...run, state: 'done' })),
    })
    await trace.refresh()
    expect(ended).toHaveBeenCalledTimes(1)
  } finally {
    trace.dispose()
  }
})
it('restores a relocated record point under its existing identity with disabled and hit-count intent', async () => {
  const node = fakeNode()
  const debug = fakeDebugger([{ id: 'sample-existing', line: 4 }])
  debug.known[0].line = 5
  const trace = new TraceSession(node.rpc, debug, () => {})
  try {
    await trace.savePoint('sample-source', 4, {
      take: ['sample'],
      enabled: false,
      hitCondition: '2',
    })
    expect(trace.points.map((point) => point.breakpoint_id)).toEqual(['sample-existing'])
    expect(debug.setBreakpoint).toHaveBeenCalledWith(
      'sample-existing',
      'sample-source',
      4,
      undefined,
      {
        enabled: false,
        hit_condition: '2',
      }
    )
    expect(debug.known).toHaveLength(1)
  } finally {
    trace.dispose()
  }
})
it('lists runs of the observed process only', async () => {
  const s = new TraceSession(fakeNode().rpc, fakeDebugger(), () => {})
  try {
    await s.refresh()
    s.runs.push({ ...s.runs[0], id: 'sample-other-run', debug_session_id: 'sample-other-debug' })
    expect(s.summaries()).toHaveLength(1)
  } finally {
    s.dispose()
  }
})

it('refreshes recording state after removing the final point', async () => {
  const s = new TraceSession(fakeNode().rpc, fakeDebugger(), () => {})
  await s.savePoint('sample-source', 4, { take: ['sample'] })
  expect(s.recording()).toBeDefined()
  await s.removePoint(s.points[0].breakpoint_id)
  expect(s.recording()).toBeUndefined()
  s.dispose()
})

it('does not list runs with no recorded evidence', async () => {
  const s = new TraceSession(fakeNode().rpc, fakeDebugger(), () => {})
  await s.refresh()
  s.runs[0].steps = 0
  expect(s.summaries()).toEqual([])
  s.dispose()
})

it('keeps disabled breakpoint intent when editing a record condition', async () => {
  const node = fakeNode(),
    debug = fakeDebugger([{ id: 'sample-disabled', line: 4 }])
  debug.known[0].state = 'disabled' as never
  const trace = new TraceSession(node.rpc, debug, () => {})
  try {
    await trace.savePoint('sample-source', 4, { take: ['sample'], when: 'sample.ready' })
    expect(debug.setBreakpoint).toHaveBeenCalledWith(
      'sample-disabled',
      'sample-source',
      4,
      'sample.ready',
      { enabled: false }
    )
  } finally {
    trace.dispose()
  }
})

it('retains record registration when cleanup has no confirmed receipt', async () => {
  const node = fakeNode(),
    debug = fakeDebugger()
  vi.mocked(debug.setBreakpoint).mockResolvedValueOnce({
    outcome: 'outcome_unknown',
    code: 'dispatch_uncertain',
  })
  vi.mocked(debug.removeBreakpoint).mockResolvedValueOnce(undefined)
  const trace = new TraceSession(node.rpc, debug, () => {})
  try {
    await expect(trace.savePoint('sample-source', 8, { take: ['sample'] })).rejects.toThrow()
    expect(trace.points).toHaveLength(1)
    expect(node.calls.filter((c) => c.method === 'trace.v1.points.set')).toHaveLength(1)
  } finally {
    trace.dispose()
  }
})

it('does not hide an unconfirmed record point stop and removes a newly uncertain breakpoint', async () => {
  const node = fakeNode(),
    debug = fakeDebugger()
  vi.mocked(debug.setBreakpoint).mockResolvedValueOnce({
    outcome: 'outcome_unknown',
    code: 'dispatch_uncertain',
  })
  const trace = new TraceSession(node.rpc, debug, () => {})
  try {
    await expect(trace.savePoint('sample-source', 8, { take: ['sample'] })).rejects.toThrow()
    expect(debug.removeBreakpoint).toHaveBeenCalledWith(expect.any(String))
    const id = trace.points[0]?.breakpoint_id ?? 'sample-unconfirmed'
    trace.points = [{ breakpoint_id: id, take: ['sample'] }]
    expect(
      trace.isRecordStop({
        selected_thread_id: 1,
        breakpoints: [{ breakpoint_id: id, status: 'pending' }],
        threads: [{ thread_id: 1, stop: { hit_breakpoint_ids: [id] } }],
      } as never)
    ).toBe(false)
  } finally {
    trace.dispose()
  }
})

// TraceSession reads only the session's identity and its project from the snapshot.
const snapshot = () =>
  ({
    debug_session_id: 'sample-debug',
    target: { project_id: 'sample-project' },
  }) as unknown as DebuggerSnapshot

/** A node that keeps record points and one run in memory, answering as `trace.v1` does. */
function fakeNode() {
  const calls: { method: string; params: any }[] = []
  let points: { breakpoint_id: string; take: string[]; note?: string }[] = []
  const request = vi.fn(async (method: string, params: any) => {
    calls.push({ method, params })
    switch (method) {
      case 'trace.v1.points.list':
        return { points }
      case 'trace.v1.points.set':
        points = [
          ...points.filter(
            (p) =>
              !params.remove.includes(p.breakpoint_id) &&
              !params.upsert.some((u: any) => u.breakpoint_id === p.breakpoint_id)
          ),
          ...params.upsert,
        ]
        return { points }
      case 'trace.v1.status':
        return {
          folder: '/sample/project/.abele/runs',
          chosen: false,
          recording: points.length
            ? { run_id: 'run-1', steps: 3, started_at: new Date(Date.now() - 5000).toISOString() }
            : null,
        }
      case 'trace.v1.runs':
        return {
          folder: '/sample/project/.abele/runs',
          chosen: false,
          runs: [
            {
              id: 'run-1',
              name: 'Sample run',
              debug_session_id: 'sample-debug',
              started_at: '2026-01-02T03:04:05.000Z',
              state: 'recording',
              steps: 3,
              bytes: 10,
            },
          ],
        }
      case 'trace.v1.run':
        return {
          run: {
            id: 'run-1',
            name: 'Sample run',
            debug_session_id: 'sample-debug',
            started_at: '2026-01-02T03:04:05.000Z',
            state: 'recording',
            steps: 3,
            bytes: 10,
          },
          points: points.map((p) => ({
            ...p,
            file: 'src/sample.ts',
            line: 4,
            hits: 3,
            last: 'sample { items: 2 }',
          })),
          steps: [],
          marks: [],
          folder: '/sample/project/.abele/runs',
        }
      case 'trace.v1.folder.set':
        return { folder: params.folder, chosen: true }
    }
    throw new Error(`unexpected ${method}`)
  })
  return { request, calls, rpc: new TraceRpc(request) }
}

function fakeDebugger(existing: { id: string; line: number; condition?: string }[] = []) {
  const known = existing.map((b) => ({
    id: b.id,
    sourceId: 'sample-source',
    file: 'src/sample.ts',
    line: b.line,
    requestedLine: b.line,
    state: 'set' as const,
    ...(b.condition ? { condition: b.condition } : {}),
  }))
  const debug: TraceBreakpoints & { known: typeof known } = {
    known,
    snapshot: snapshot(),
    knownBreakpoints: () => known,
    setBreakpoint: vi.fn(async (id, sourceId, line, condition) => {
      const at = known.findIndex((k) => k.id === id)
      const next = {
        id,
        sourceId,
        file: 'src/sample.ts',
        line,
        requestedLine: line,
        state: 'set' as const,
        ...(condition ? { condition } : {}),
      }
      if (at >= 0) known[at] = next
      else known.push(next)
    }),
    removeBreakpoint: vi.fn(async (id) => {
      known.splice(
        known.findIndex((k) => k.id === id),
        1
      )
      return { outcome: 'completed' }
    }),
  }
  return debug
}

describe('setting up a record point', () => {
  it('replaces an adapter log point when converting it to a record point with the same condition', async () => {
    const node = fakeNode(),
      debug = fakeDebugger([{ id: 'sample-log', line: 4, condition: 'n > 0' }])
    Object.assign(debug.known[0], { kind: 'log', logMessage: 'value {n}' })
    const trace = new TraceSession(node.rpc, debug, () => {})
    try {
      await trace.savePoint('sample-source', 4, { take: ['n'], when: 'n > 0' })
      expect(debug.setBreakpoint).toHaveBeenCalledWith('sample-log', 'sample-source', 4, 'n > 0')
    } finally {
      trace.dispose()
    }
  })
  it('does not claim that an uncertain breakpoint save made no change', async () => {
    const node = fakeNode(),
      debug = fakeDebugger()
    vi.mocked(debug.setBreakpoint).mockResolvedValueOnce({
      outcome: 'outcome_unknown',
      dispatch: 'possible',
      code: 'dispatch_uncertain',
    })
    const trace = new TraceSession(node.rpc, debug, () => {})
    try {
      await expect(
        trace.savePoint('sample-source', 4, { take: ['n'], when: 'n < 4' })
      ).rejects.toThrow(/record point.*could not be confirmed/i)
    } finally {
      trace.dispose()
    }
  })
  it('tells the source editor when a conditional point still needs approval', async () => {
    const node = fakeNode(),
      debug = fakeDebugger()
    vi.mocked(debug.setBreakpoint).mockResolvedValueOnce({ outcome: 'pending' })
    const trace = new TraceSession(node.rpc, debug, () => {})
    try {
      await expect(
        trace.savePoint('sample-source', 4, { take: ['n'], when: 'n < 4 && n > 0' })
      ).resolves.toEqual({ pending: true })
    } finally {
      trace.dispose()
    }
  })
  it('reports a refused conditional breakpoint instead of claiming the record point was saved', async () => {
    const node = fakeNode(),
      debug = fakeDebugger()
    vi.mocked(debug.setBreakpoint).mockResolvedValueOnce({
      outcome: 'rejected',
      code: 'build_identity_unverified',
    })
    const trace = new TraceSession(node.rpc, debug, () => {})
    try {
      await expect(
        trace.savePoint('sample-source', 4, { take: ['n'], when: 'n > 0 && n < 4' })
      ).rejects.toThrow(/record point.*could not be confirmed/i)
    } finally {
      trace.dispose()
    }
  })
  it('sends what to take before the breakpoint, so a hit never comes first', async () => {
    const node = fakeNode()
    const debug = fakeDebugger()
    const order: string[] = []
    node.request.mockImplementationOnce(async (method, params) => {
      order.push(method)
      return { points: params.upsert }
    })
    ;(debug.setBreakpoint as any).mockImplementationOnce(async () => order.push('breakpoint'))
    const s = new TraceSession(node.rpc, debug, () => {})
    await s.savePoint('sample-source', 4, { take: ['sample'], note: ' Sample read ' })
    expect(order).toEqual(['trace.v1.points.set', 'breakpoint'])
    const sent = node.request.mock.calls[0]![1].upsert[0]
    expect(sent).toMatchObject({ take: ['sample'], note: 'Sample read' })
    expect(debug.setBreakpoint).toHaveBeenCalledWith(
      sent.breakpoint_id,
      'sample-source',
      4,
      undefined
    )
  })

  it('turns a breakpoint already on the line into a record point without setting it again', async () => {
    const node = fakeNode()
    const debug = fakeDebugger([{ id: 'bp-1', line: 4 }])
    const s = new TraceSession(node.rpc, debug, () => {})
    await s.savePoint('sample-source', 4, { take: ['sample'] })
    expect(debug.setBreakpoint).not.toHaveBeenCalled()
    expect(s.breakpoints()).toEqual([
      expect.objectContaining({ line: 4, kind: 'record', take: ['sample'], hits: 3 }),
    ])
    // A new condition goes with the breakpoint, through its usual approval.
    await s.savePoint('sample-source', 4, { take: ['sample'], when: 'sample.ok' })
    expect(debug.setBreakpoint).toHaveBeenCalledWith('bp-1', 'sample-source', 4, 'sample.ok')
  })

  it('makes a record point a breakpoint again, or removes both', async () => {
    const node = fakeNode()
    const debug = fakeDebugger([
      { id: 'bp-1', line: 4 },
      { id: 'bp-2', line: 9 },
    ])
    const s = new TraceSession(node.rpc, debug, () => {})
    await s.savePoint('sample-source', 4, { take: ['a'] })
    await s.savePoint('sample-source', 9, { take: ['b'] })
    await s.toBreakpoint('bp-1')
    expect(s.breakpoints().map((b) => b.kind)).toEqual([undefined, 'record'])
    await s.removePoint('bp-2')
    expect(debug.removeBreakpoint).toHaveBeenCalledWith('bp-2')
    expect(s.points).toEqual([])
  })
})

describe('what the panel shows of a recording', () => {
  it('reads the run being written and the runs of the project', async () => {
    const node = fakeNode()
    const debug = fakeDebugger([{ id: 'bp-1', line: 4 }])
    const changed = vi.fn()
    const s = new TraceSession(node.rpc, debug, changed)
    await s.refresh()
    expect(s.recording()).toBeUndefined()
    await s.savePoint('sample-source', 4, { take: ['sample'] })
    expect(s.recording()).toMatchObject({ steps: 3, folder: '/sample/project/.abele/runs' })
    expect(s.summaries()).toEqual([
      expect.objectContaining({ id: 'run-1', name: 'Sample run', steps: 3 }),
    ])
    expect(s.pointAt('sample-source', 4)?.id).toBe('bp-1')
    expect(s.pointAt('sample-source', 5)).toBeUndefined()
    expect(changed).toHaveBeenCalled()
  })
})

describe('a stop on record points', () => {
  it('is told apart from a stop the person has to look at', async () => {
    const node = fakeNode()
    const debug = fakeDebugger([
      { id: 'bp-1', line: 4 },
      { id: 'bp-2', line: 9 },
    ])
    const s = new TraceSession(node.rpc, debug, () => {})
    await s.savePoint('sample-source', 4, { take: ['a'] })
    const stopped = (hits: string[]) =>
      ({
        ...snapshot(),
        selected_thread_id: 1,
        breakpoints: [{ breakpoint_id: 'bp-1', status: 'verified' }],
        threads: [{ thread_id: 1, stop: { hit_breakpoint_ids: hits } }],
      }) as unknown as DebuggerSnapshot
    expect(s.isRecordStop(stopped(['bp-1']))).toBe(true)
    expect(s.isRecordStop(stopped(['bp-1', 'bp-2']))).toBe(false)
    expect(s.isRecordStop(stopped([]))).toBe(false)
    for (const reason of ['exception', 'pause', 'step']) {
      const state = stopped(['bp-1'])
      state.threads[0].stop!.reason = reason
      expect(s.isRecordStop(state)).toBe(false)
    }
  })
})

describe('a run that ends', () => {
  it('is handed on once, when the run being written is written no more, and never as a note', async () => {
    const node = fakeNode()
    const s = new TraceSession(node.rpc, fakeDebugger([{ id: 'bp-1', line: 4 }]), () => {})
    const ended = vi.fn()
    s.onRunEnded(ended)
    await s.savePoint('sample-source', 4, { take: ['sample'] })
    expect(s.status?.recording?.run_id).toBe('run-1')
    expect(ended).not.toHaveBeenCalled()
    // The program stopped: the node has no run in writing now.
    await s.removePoint('bp-1')
    await s.refresh()
    expect(ended).toHaveBeenCalledTimes(1)
    expect(ended).toHaveBeenCalledWith('run-1')
    await s.refresh()
    expect(ended).toHaveBeenCalledTimes(1)
    expect(node.calls.some((c) => /note/i.test(c.method))).toBe(false)
  })
})

describe('reading the runs again', () => {
  it('joins a read under way, so a read that must be fresh waits for it and reads once more', async () => {
    const node = fakeNode()
    const s = new TraceSession(node.rpc, fakeDebugger(), () => {})
    const first = s.refresh()
    expect(s.refresh()).toBe(first)
    await first
    const before = node.calls.length
    await s.refresh()
    expect(node.calls.length).toBeGreaterThan(before)
  })
})

describe('a run being written', () => {
  it('is read again every two seconds until the node has closed it, and no longer once disposed', async () => {
    vi.useFakeTimers()
    try {
      const node = fakeNode()
      const s = new TraceSession(node.rpc, fakeDebugger([{ id: 'bp-1', line: 4 }]), () => {})
      const ended = vi.fn()
      s.onRunEnded(ended)
      await s.savePoint('sample-source', 4, { take: ['sample'] })
      const reads = () => node.calls.filter((c) => c.method === 'trace.v1.status').length
      const before = reads()
      await vi.advanceTimersByTimeAsync(2100)
      expect(reads()).toBe(before + 1)
      // The node closes the run (here: its points go) and the next read sees it.
      node.request.mockClear()
      await s.removePoint('bp-1')
      await vi.advanceTimersByTimeAsync(2100)
      expect(ended).toHaveBeenCalledWith('run-1')
      const after = reads()
      await vi.advanceTimersByTimeAsync(6000)
      expect(reads()).toBe(after)
      s.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})

it('keeps captures separate when another requested line resolves onto the new line', async () => {
  const node = fakeNode(),
    debug = fakeDebugger([{ id: 'sample-first', line: 6 }])
  debug.known[0].line = 7
  const trace = new TraceSession(node.rpc, debug, () => {})
  try {
    await trace.savePoint('sample-source', 6, { take: ['cart'] })
    await trace.savePoint('sample-source', 7, { take: ['promo'] })
    expect(trace.points).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ breakpoint_id: 'sample-first', take: ['cart'] }),
        expect.objectContaining({ take: ['promo'] }),
      ])
    )
    expect(trace.points).toHaveLength(2)
  } finally {
    trace.dispose()
  }
})

it('keeps record captures when breakpoint removal has an unknown outcome', async () => {
  const node = fakeNode(),
    debug = fakeDebugger()
  const trace = new TraceSession(node.rpc, debug, () => {})
  try {
    await trace.savePoint('sample-source', 4, { take: ['cart'] })
    const id = trace.points[0].breakpoint_id
    vi.mocked(debug.removeBreakpoint).mockResolvedValue({ outcome: 'outcome_unknown' })
    await expect(trace.removePoint(id)).rejects.toThrow()
    expect(trace.points).toEqual([expect.objectContaining({ breakpoint_id: id, take: ['cart'] })])
  } finally {
    trace.dispose()
  }
})
