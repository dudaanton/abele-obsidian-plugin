import { expect, it, vi } from 'vitest'
import {
  dispatchHostMutation,
  dispatchHostCommand,
  dispatchHostRead,
  resolveHostReadConnection,
} from '@/ai/tools/node/hostDispatch'
import type { NodeAgentHost } from '@/ai/tools/node/call'
import type { NodeScopeChat } from '@/ai/nodeScope'
import { createHostTools } from '@/ai/tools/node/hostReadTools'
import * as hostDispatch from '@/ai/tools/node/hostDispatch'

it('reports a definitive launch rejection to the originating turn without replaying it', async () => {
  const call = vi
    .fn()
    .mockResolvedValue({ state: 'failed', code: 'permission_denied', message: 'Sample refusal' })
  const onLaunchFailure = vi.fn()
  await expect(
    dispatchHostCommand(
      'run',
      { command: 'echo sample' },
      {
        grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
        mixed: false,
        chatId: 'sample-chat',
        mode: 'bypass',
        resolve: () => ({ client: { call }, check: vi.fn() }),
        approveCommand: vi.fn(),
        findOperation: () => 'sample-operation',
        retainOperation: vi.fn(),
        onLaunchFailure,
      }
    )
  ).rejects.toThrow('Sample refusal')
  expect(onLaunchFailure).toHaveBeenCalledOnce()
  expect(call).toHaveBeenCalledExactlyOnceWith('host.v1.result', {
    chat_id: 'sample-chat',
    op_id: 'sample-operation',
  })
})

it('marks a reopened run offline until fresh node status arrives', async () => {
  const call = vi
    .fn()
    .mockRejectedValue(Object.assign(new Error('Lost transport'), { code: 'outcome_unknown' }))
  const fresh = vi.fn().mockResolvedValue({
    run_id: 'sample-reopened',
    cwd: '~',
    next: 0,
    state: 'exited',
    exit_code: 0,
    signal: null,
    truncated: false,
    stdout: '',
    stderr: '',
    chunks: [],
  })
  const publish = vi.fn()
  await hostDispatch.observeHostRun(
    {
      client: { call },
      check: vi.fn(),
      reconnect: async () => ({ client: { call: fresh }, check: vi.fn() }),
    },
    'sample-chat',
    'sample-reopened',
    publish
  )
  expect(publish).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ run_id: 'sample-reopened' }),
    expect.any(Function),
    true
  )
  expect(publish).toHaveBeenLastCalledWith(
    expect.objectContaining({ state: 'exited' }),
    expect.any(Function)
  )
})

it('does not publish running controls for a reopened run the node has forgotten', async () => {
  const saved = {
    run_id: 'sample-forgotten',
    cwd: '~',
    next: 0,
    state: 'running' as const,
    exit_code: null,
    signal: null,
    truncated: false,
    stdout: '',
    stderr: '',
    chunks: [],
  }
  const call = vi
    .fn()
    .mockRejectedValue(Object.assign(new Error('Missing run'), { code: 'not_found' }))
  const publish = vi.fn()
  await expect(
    hostDispatch.observeHostRun(
      { client: { call }, check: vi.fn() },
      'sample-chat',
      saved,
      publish,
      undefined,
      true
    )
  ).resolves.toMatchObject({ state: 'outcome_unknown' })
  expect(publish).toHaveBeenCalledOnce()
  expect(publish.mock.calls[0][0]).toMatchObject({ state: 'outcome_unknown' })
})

it.each([false, true])(
  'observes a recovered launch receipt without replay (same call %s)',
  async (sameCall) => {
    const run = {
      run_id: 'sample-recovered',
      cwd: '/sample',
      next: 0,
      state: 'running',
      exit_code: null,
      signal: null,
      truncated: false,
      stdout: '',
      stderr: '',
      chunks: [],
    }
    const call = vi.fn()
    if (sameCall)
      call.mockRejectedValueOnce(
        Object.assign(new Error('Lost reply'), { code: 'outcome_unknown' })
      )
    call.mockResolvedValueOnce({ state: 'pending' })
    if (sameCall)
      call.mockRejectedValueOnce(
        Object.assign(new Error('Lost receipt read'), { code: 'outcome_unknown' })
      )
    call
      .mockResolvedValueOnce({ state: 'done', value: run })
      .mockResolvedValue({ ...run, state: 'exited', exit_code: 0 })
    const onOutput = vi.fn()
    await expect(
      dispatchHostCommand(
        'run',
        { command: 'echo sample' },
        {
          grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
          mixed: false,
          chatId: 'sample-chat',
          mode: 'bypass',
          resolve: () => ({
            client: { call },
            check: vi.fn(),
            reconnect: async () => ({ client: { call }, check: vi.fn() }),
          }),
          approveCommand: vi.fn(),
          findOperation: () => (sameCall ? undefined : 'sample-operation'),
          retainOperation: async () => 'sample-operation',
          onOutput,
        }
      )
    ).resolves.toMatchObject({ state: 'exited' })
    expect(onOutput).toHaveBeenNthCalledWith(1, run, expect.any(Function))
    expect(call.mock.calls.map(([method]) => method)).toEqual([
      ...(sameCall ? ['host.v1.run'] : []),
      'host.v1.result',
      'host.v1.result',
      ...(sameCall ? ['host.v1.result'] : []),
      'host.v1.status',
      'host.v1.status',
    ])
  }
)

it('restores a saved command at its cursor and stops the same run', async () => {
  const saved = {
    run_id: 'sample-restored',
    cwd: '/sample',
    next: 9,
    state: 'running' as const,
    exit_code: null,
    signal: null,
    truncated: false,
    stdout: 'prior',
    stderr: '',
    chunks: [{ stream: 'stdout' as const, text: 'prior' }],
  }
  const call = vi.fn().mockResolvedValue({ ...saved, chunks: [], state: 'cancelled' })
  let stop!: () => Promise<void>
  const publish = vi.fn((_run, cancel: () => Promise<void>) => {
    stop = cancel
  })
  await hostDispatch.observeHostRun(
    { client: { call }, check: vi.fn() },
    'sample-chat',
    saved,
    publish
  )
  expect(publish).toHaveBeenNthCalledWith(1, saved, expect.any(Function))
  expect(call).toHaveBeenNthCalledWith(1, 'host.v1.status', {
    chat_id: 'sample-chat',
    run_id: 'sample-restored',
    cursor: 9,
    wait_ms: 25000,
  })
  await stop()
  expect(call).toHaveBeenLastCalledWith('host.v1.cancel', {
    chat_id: 'sample-chat',
    run_id: 'sample-restored',
  })
})

it.each(['a'.repeat(64), null, undefined])(
  'requires a read version or exclusive creation before a whole-file write (%s)',
  async (version) => {
    const call = vi.fn().mockResolvedValue({ change_id: 'sample-change' })
    const approve = vi.fn()
    const pending = dispatchHostMutation(
      'write',
      {
        path: 'sample.txt',
        text: 'new',
        ...(version === undefined ? {} : { if_version: version }),
      },
      {
        grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
        mixed: false,
        chatId: 'sample-chat',
        resolve: () => ({ client: { call }, check: vi.fn() }),
        mode: 'bypass',
        approve,
        retainOperation: async () => 'sample-operation',
      }
    )
    if (version === undefined) {
      await expect(pending).rejects.toThrow(/read the file first/i)
      expect(call).not.toHaveBeenCalled()
    } else {
      await pending
      expect(call).toHaveBeenCalledExactlyOnceWith(
        'host.v1.write',
        expect.objectContaining({ if_version: version })
      )
    }
    expect(approve).not.toHaveBeenCalled()
  }
)

it.each([false, true])(
  'cancels when Chat Stop precedes the receipt (cancel drops %s)',
  async (drop) => {
    const controller = new AbortController()
    const stopped = { run_id: 'sample-run', state: 'cancelled', chunks: [], next: 0 }
    const call = vi.fn(async (method: string) => {
      if (method === 'host.v1.run') controller.abort()
      if (method === 'host.v1.cancel' && drop)
        throw Object.assign(new Error('Lost cancel'), { code: 'outcome_unknown' })
      return { ...stopped, state: method === 'host.v1.run' ? 'running' : 'cancelled' }
    })
    const fresh = vi.fn().mockResolvedValue(stopped)
    await expect(
      dispatchHostCommand(
        'run',
        { command: 'echo sample' },
        {
          grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
          mixed: false,
          chatId: 'sample-chat',
          mode: 'bypass',
          signal: controller.signal,
          resolve: () => ({
            client: { call },
            check: vi.fn(),
            reconnect: async () => ({ client: { call: fresh }, check: vi.fn() }),
          }),
          approveCommand: vi.fn(),
          retainOperation: async () => 'sample-operation',
        }
      )
    ).resolves.toMatchObject({ state: 'cancelled' })
    expect(call).toHaveBeenNthCalledWith(2, 'host.v1.cancel', {
      chat_id: 'sample-chat',
      run_id: 'sample-run',
    })
    if (drop)
      expect(fresh).toHaveBeenNthCalledWith(1, 'host.v1.cancel', {
        chat_id: 'sample-chat',
        run_id: 'sample-run',
      })
  }
)

it('follows a foreground command past the old time and output page limits', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(121_000)
  let page = 0
  const call = vi.fn(async (method: string) => {
    if (method === 'host.v1.status') page++
    return {
      run_id: 'sample-long-run',
      state: page < 66 ? 'running' : 'exited',
      next: Math.min(page, 66),
      chunks: page ? [{ stream: 'stdout', text: String(page) }] : [],
      exit_code: page >= 66 ? 0 : null,
    }
  })
  try {
    await expect(
      dispatchHostCommand(
        'run',
        { command: 'echo sample' },
        {
          grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
          mixed: false,
          chatId: 'sample-chat',
          mode: 'bypass',
          resolve: () => ({ client: { call }, check: vi.fn() }),
          approveCommand: vi.fn(),
          retainOperation: async () => 'sample-operation',
          onOutput: vi.fn(),
        }
      )
    ).resolves.toMatchObject({ state: 'exited', exit_code: 0 })
    expect(page).toBe(67)
  } finally {
    clock.mockRestore()
  }
})

it.each(['disconnected', 'outcome_unknown', 'timeout'])(
  'resumes observation after %s at the same cursor',
  async (code) => {
    const initial = { run_id: 'sample-run', state: 'running', chunks: [], next: 7 }
    const call = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(Object.assign(new Error('Disconnected'), { code }))
    const status = vi.fn().mockResolvedValue({ ...initial, state: 'exited', exit_code: 0 })
    const reconnect = vi.fn(async () => ({ client: { call: status }, check: vi.fn() }))
    await expect(
      dispatchHostCommand(
        'run',
        { command: 'echo sample' },
        {
          grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
          mixed: false,
          chatId: 'sample-chat',
          mode: 'bypass',
          resolve: () => ({ client: { call }, check: vi.fn(), reconnect }),
          approveCommand: vi.fn(),
          retainOperation: async () => 'sample-operation',
          onOutput: vi.fn(),
        }
      )
    ).resolves.toMatchObject({ state: 'exited' })
    expect(reconnect).toHaveBeenCalledOnce()
    expect(status).toHaveBeenNthCalledWith(1, 'host.v1.status', {
      chat_id: 'sample-chat',
      run_id: 'sample-run',
      cursor: 7,
      wait_ms: 25000,
    })
  }
)

it('returns the background receipt while continuing to follow its output', async () => {
  const receipt = {
    cwd: '/sample',
    run_id: 'sample-operation',
    state: 'running',
    next: 0,
    exit_code: null,
    signal: null,
    truncated: false,
    stdout: '',
    stderr: '',
    chunks: [],
  }
  const stopped = { ...receipt, state: 'cancelled' }
  let finish!: (value: typeof stopped) => void
  const wait = new Promise<typeof stopped>((resolve) => {
    finish = resolve
  })
  const call = vi
    .fn()
    .mockResolvedValueOnce(receipt)
    .mockReturnValueOnce(wait)
    .mockResolvedValue(stopped)
  let reportTerminal!: () => void
  const terminal = new Promise<void>((resolve) => {
    reportTerminal = resolve
  })
  const onOutput = vi.fn((run) => {
    if (run.state === 'cancelled') reportTerminal()
  })
  await expect(
    dispatchHostCommand(
      'run',
      { command: 'echo sample', background: true },
      {
        grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
        mixed: false,
        chatId: 'sample-chat',
        mode: 'bypass',
        resolve: () => ({ client: { call }, check: vi.fn() }),
        approveCommand: vi.fn(),
        retainOperation: async () => 'sample-operation',
        onOutput,
      }
    )
  ).resolves.toEqual(receipt)
  expect(onOutput).toHaveBeenCalledTimes(1)
  expect(call.mock.calls[1][0]).toBe('host.v1.status')
  finish(stopped)
  await terminal
  expect(onOutput).toHaveBeenCalledTimes(2)
})

it('publishes ordered running output before a foreground command completes', async () => {
  const first = {
    cwd: '/sample',
    run_id: 'sample-operation',
    state: 'running',
    next: 1,
    exit_code: null,
    signal: null,
    truncated: false,
    stdout: 'first',
    stderr: '',
    chunks: [{ stream: 'stdout', text: 'first' }],
  }
  const second = {
    ...first,
    state: 'exited',
    exit_code: 0,
    next: 2,
    stdout: '',
    stderr: 'second',
    chunks: [{ stream: 'stderr', text: 'second' }],
  }
  const call = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
    .mockResolvedValueOnce({ ...second, chunks: [], stderr: '' })
  const onOutput = vi.fn()
  await dispatchHostCommand(
    'run',
    { command: 'echo sample' },
    {
      grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
      mixed: false,
      chatId: 'sample-chat',
      mode: 'bypass',
      resolve: () => ({ client: { call }, check: vi.fn() }),
      approveCommand: vi.fn(),
      retainOperation: async () => 'sample-operation',
      onOutput,
    }
  )
  expect(call.mock.calls[0][1].background).toBe(true)
  expect(call.mock.calls[1]).toEqual([
    'host.v1.status',
    {
      chat_id: 'sample-chat',
      run_id: 'sample-operation',
      cursor: 1,
      wait_ms: 25000,
    },
  ])
  expect(onOutput.mock.calls[0][0].state).toBe('running')
  expect(onOutput.mock.calls.at(-1)?.[0].chunks).toEqual([...first.chunks, ...second.chunks])
})

it('sends Stop for the exact run even before the first status response', async () => {
  const receipt = {
    cwd: '/sample',
    run_id: 'sample-operation',
    state: 'running',
    next: 0,
    exit_code: null,
    signal: null,
    truncated: false,
    stdout: '',
    stderr: '',
    chunks: [],
  }
  const stopped = { ...receipt, state: 'cancelled' }
  const call = vi.fn(async (method: string) => (method === 'host.v1.run' ? receipt : stopped))
  let stopping: Promise<void> | undefined
  await dispatchHostCommand(
    'run',
    { command: 'echo sample' },
    {
      grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
      mixed: false,
      chatId: 'sample-chat',
      mode: 'bypass',
      resolve: () => ({ client: { call } as never, check: vi.fn() }),
      approveCommand: vi.fn(),
      retainOperation: async () => 'sample-operation',
      onOutput: (run, stop) => {
        if (run.state === 'running') stopping = stop()
      },
    }
  )
  await stopping
  expect(call).toHaveBeenNthCalledWith(2, 'host.v1.cancel', {
    chat_id: 'sample-chat',
    run_id: 'sample-operation',
  })
})

it('drains terminal command pages in cursor order without rerunning the command', async () => {
  const first = {
    cwd: '/sample',
    run_id: 'sample-operation',
    state: 'exited',
    exit_code: 0,
    signal: null,
    truncated: false,
    next: 1,
    chunks: [{ stream: 'stdout', text: 'first\n' }],
    stdout: 'first\n',
    stderr: '',
  }
  const second = {
    ...first,
    next: 2,
    stdout: '',
    stderr: 'second\n',
    chunks: [{ stream: 'stderr', text: 'second\n' }],
  }
  const end = { ...second, chunks: [], stderr: '' }
  const call = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
    .mockResolvedValueOnce(end)
  await expect(
    dispatchHostCommand(
      'run',
      { command: 'echo sample' },
      {
        grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
        mixed: false,
        chatId: 'sample-chat',
        resolve: () => ({ client: { call }, check: vi.fn() }),
        mode: 'bypass',
        approveCommand: vi.fn(),
        retainOperation: async () => 'sample-operation',
      }
    )
  ).resolves.toMatchObject({ next: 2, chunks: [...first.chunks, ...second.chunks] })
  expect(call.mock.calls.map(([method, params]) => [method, params.cursor])).toEqual([
    ['host.v1.run', undefined],
    ['host.v1.status', 1],
    ['host.v1.status', 2],
  ])
})

it('looks up a retained command without asking again or replaying it', async () => {
  const receipt = {
    run_id: 'sample-operation',
    state: 'exited',
    cwd: '/sample',
    exit_code: 0,
    signal: null,
    truncated: false,
    stdout: '',
    stderr: '',
    chunks: [],
    next: 0,
  }
  const call = vi.fn().mockResolvedValue({ state: 'done', value: receipt })
  const approveCommand = vi.fn()
  const retainOperation = vi.fn()
  await expect(
    dispatchHostCommand(
      'run',
      { command: 'echo sample' },
      {
        grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
        mixed: false,
        chatId: 'sample-chat',
        resolve: () => ({ client: { call }, check: vi.fn() }),
        mode: 'ask',
        approveCommand,
        retainOperation,
        findOperation: () => 'sample-operation',
      }
    )
  ).resolves.toEqual(receipt)
  expect(call).toHaveBeenCalledExactlyOnceWith('host.v1.result', {
    chat_id: 'sample-chat',
    op_id: 'sample-operation',
  })
  expect(approveCommand).not.toHaveBeenCalled()
  expect(retainOperation).not.toHaveBeenCalled()
})

it('offers explicit host aliases only when registered tools share the chat', () => {
  const grant = { kind: 'host', node_id: 'sample-node', access: 'run' } as const
  const folder = { kind: 'node', node_id: 'sample-folder', access: 'read' } as const
  const session = {
    kind: 'chat',
    effectiveNodeScope: [grant],
    ensureHostChatId: vi.fn(),
  } as unknown as Parameters<typeof createHostTools>[0]
  expect(createHostTools(session).map((tool) => tool.name)).toEqual([
    'node_ls',
    'node_read',
    'node_search',
    'node_write',
    'node_edit',
    'node_command_run',
    'node_command_status',
    'node_command_cancel',
  ])
  Object.assign(session, { effectiveNodeScope: [grant, folder] })
  expect(createHostTools(session).map((tool) => tool.name)).toEqual([
    'host_ls',
    'host_read',
    'host_search',
    'host_write',
    'host_edit',
    'host_command_run',
    'host_command_status',
    'host_command_cancel',
  ])
})

it('approves the exact command before retaining it and allows immediate cancellation', async () => {
  const call = vi.fn().mockResolvedValue({ run_id: 'sample-run', state: 'running' })
  const approveCommand = vi.fn().mockResolvedValue(true)
  const retainOperation = vi.fn().mockResolvedValue('sample-operation')
  const context = {
    grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }] as const,
    mixed: false,
    chatId: 'sample-chat',
    resolve: () => ({ client: { call }, check: vi.fn(), shell: '/bin/sh', cwd: '/sample' }),
    mode: 'ask' as const,
    approveCommand,
    retainOperation,
  }
  await dispatchHostCommand(
    'run',
    { command: 'echo sample', justification: 'Check the shell' },
    context
  )
  expect(approveCommand).toHaveBeenCalledWith('sample-node', {
    command: 'echo sample',
    cwd: '/sample',
    shell: '/bin/sh',
    justification: 'Check the shell',
  })
  expect(approveCommand.mock.invocationCallOrder[0]).toBeLessThan(
    retainOperation.mock.invocationCallOrder[0]
  )
  expect(call).toHaveBeenNthCalledWith(1, 'host.v1.run', {
    command: 'echo sample',
    cwd: '/sample',
    chat_id: 'sample-chat',
    op_id: 'sample-operation',
  })
  await dispatchHostCommand('cancel', { run_id: 'sample-run' }, context)
  expect(call).toHaveBeenNthCalledWith(2, 'host.v1.cancel', {
    chat_id: 'sample-chat',
    run_id: 'sample-run',
  })
  expect(approveCommand).toHaveBeenCalledTimes(1)
  expect(retainOperation).toHaveBeenCalledTimes(1)
})

it.each([false, true])(
  'binds an approved edit to its preview version (truncated %s)',
  async (truncated) => {
    const preview = {
      path: '/sample/file',
      cwd: '/sample',
      version: 'sample-version',
      diff: 'sample',
      diff_truncated: truncated,
    }
    const call = vi.fn().mockResolvedValueOnce(preview)
    call.mockResolvedValueOnce({ ...preview, offset: 1, text: 'sample old text' })
    call.mockResolvedValueOnce({ ...preview, change_id: 'sample-change' })
    const approve = vi.fn().mockResolvedValue(true)
    const retainOperation = vi.fn().mockResolvedValue('sample-operation')
    await dispatchHostMutation(
      'edit',
      { path: 'file', old_text: 'old', new_text: 'new' },
      {
        grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
        mixed: false,
        chatId: 'sample-chat',
        resolve: () => ({ client: { call }, check: vi.fn() }),
        mode: 'ask',
        approve,
        retainOperation,
      }
    )
    expect(approve).toHaveBeenCalledWith('sample-node', preview, {
      old: 'sample old text',
      new: 'sample new text',
    })
    expect(retainOperation).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledTimes(3)
    expect(call).toHaveBeenLastCalledWith('host.v1.edit', {
      chat_id: 'sample-chat',
      cwd: '/sample',
      path: '/sample/file',
      op_id: 'sample-operation',
      old_text: 'old',
      new_text: 'new',
      if_version: 'sample-version',
    })
  }
)

it('routes by stable host identity and rejects unissued arguments', async () => {
  const grant = { kind: 'host', node_id: 'sample-node', access: 'run' } as const
  const receipt = { cwd: '/sample', path: '/sample', entries: [] }
  const call = vi.fn().mockResolvedValue(receipt)
  const check = vi.fn()
  const resolve = vi.fn(() => ({ client: { call }, check }))
  const options = { grants: [grant], mixed: false, chatId: 'sample-chat', resolve }
  await expect(dispatchHostRead('ls', {}, options)).resolves.toEqual(receipt)
  expect(resolve).toHaveBeenCalledWith('sample-node')
  expect(call).toHaveBeenCalledExactlyOnceWith('host.v1.ls', { chat_id: 'sample-chat', cwd: '~' })
  expect(check).toHaveBeenCalledTimes(2)
  await expect(dispatchHostRead('ls', { node: 'label' }, options)).rejects.toThrow()
  await expect(dispatchHostRead('ls', {}, { ...options, mixed: true })).rejects.toThrow()
  await expect(dispatchHostRead('ls', { chat_id: 'other' }, options)).rejects.toThrow()
  expect(call).toHaveBeenCalledTimes(1)
})

it('invalidates an in-flight host response when connection authorization changes', async () => {
  const grant = { kind: 'host', node_id: 'sample-node', access: 'run' } as const
  const scopeGuard = vi.fn()
  const connection = {
    principal: () => 'sample-principal',
    authorizationGeneration: 1,
    client: {
      connected: true,
      hostDescription: { os: 'linux' },
      host: {
        call: vi.fn(async () => {
          connection.authorizationGeneration++
          return { cwd: '/sample', path: '/sample', entries: [] }
        }),
      },
    },
  }
  const guardHost = vi.fn(() => scopeGuard)
  const host = {
    connection: () => ({ ...connection }),
    ledger: { guardHost },
  } as unknown as NodeAgentHost
  const chat = {} as NodeScopeChat
  await expect(
    dispatchHostRead(
      'ls',
      {},
      {
        grants: [grant],
        mixed: false,
        chatId: 'sample-chat',
        resolve: (node) => resolveHostReadConnection(host, chat, node),
      }
    )
  ).rejects.toThrow('Node connection changed')
  expect(guardHost).toHaveBeenCalledWith(chat, 'sample-node', 'sample-principal')
  expect(scopeGuard).toHaveBeenCalledTimes(2)
})

it('does not launch a background command if Stop interrupts admission', async () => {
  const turn = new AbortController()
  const call = vi.fn().mockResolvedValue({ state: 'running' })
  await expect(
    dispatchHostCommand(
      'run',
      { command: 'echo sample', background: true },
      {
        grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
        mixed: false,
        chatId: 'sample-chat',
        mode: 'bypass',
        signal: turn.signal,
        resolve: () => ({ client: { call }, check: vi.fn() }),
        approveCommand: vi.fn(),
        retainOperation: async () => {
          turn.abort()
          return 'sample-operation'
        },
      }
    )
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(call).not.toHaveBeenCalled()
})

it('recovers an applied edit after Stop without replaying it', async () => {
  const turn = new AbortController()
  const changed = { path: '/sample.txt', change_id: 'sample-change' }
  const call = vi.fn(async () => {
    turn.abort()
    throw Object.assign(new Error('Lost receipt'), { code: 'outcome_unknown' })
  })
  const receipt = vi.fn().mockResolvedValue({ state: 'done', value: changed })
  await expect(
    dispatchHostMutation(
      'edit',
      { path: '/sample.txt', old_text: 'a', new_text: 'b' },
      {
        grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
        mixed: false,
        chatId: 'sample-chat',
        mode: 'bypass',
        signal: turn.signal,
        resolve: () => ({ client: { call }, check: () => turn.signal.throwIfAborted() }),
        receiptConnection: () => ({ client: { call: receipt }, check: vi.fn() }),
        approve: vi.fn(),
        retainOperation: async () => 'sample-operation',
      }
    )
  ).resolves.toEqual(changed)
  expect(call).toHaveBeenCalledTimes(1)
  expect(receipt).toHaveBeenCalledExactlyOnceWith('host.v1.result', {
    chat_id: 'sample-chat',
    op_id: 'sample-operation',
  })
})

it('returns the launch receipt for a background command without a progress subscriber', async () => {
  const receipt = { run_id: 'sample-run', state: 'running', chunks: [], next: 0 }
  const call = vi
    .fn()
    .mockResolvedValueOnce(receipt)
    .mockResolvedValue({ ...receipt, state: 'exited' })
  await expect(
    dispatchHostCommand(
      'run',
      { command: 'echo sample', background: true },
      {
        grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
        mixed: false,
        chatId: 'sample-chat',
        mode: 'bypass',
        signal: new AbortController().signal,
        resolve: () => ({ client: { call }, check: vi.fn() }),
        approveCommand: vi.fn(),
        retainOperation: async () => 'sample-operation',
      }
    )
  ).resolves.toEqual(receipt)
  expect(call).toHaveBeenCalledTimes(1)
})

it('backs off repeated launch receipt timeouts and wakes immediately on Stop', async () => {
  vi.useFakeTimers()
  const stop = new AbortController()
  const lifetime = new AbortController()
  const call = vi.fn().mockRejectedValue(Object.assign(new Error('Timed out'), { code: 'timeout' }))
  const check = vi.fn()
  const reconnect = vi.fn(async () => ({ client: { call }, check, reconnect }))
  try {
    const result = dispatchHostCommand(
      'run',
      { command: 'echo sample' },
      {
        grants: [{ kind: 'host', node_id: 'sample-node', access: 'run' }],
        mixed: false,
        chatId: 'sample-chat',
        mode: 'bypass',
        resolve: () => ({ client: { call }, check, reconnect }),
        approveCommand: vi.fn(),
        retainOperation: async () => 'sample-operation',
        lifetime: lifetime.signal,
        signal: stop.signal,
      }
    )
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(0)
    expect(call).toHaveBeenCalledTimes(2)
    stop.abort()
    await vi.advanceTimersByTimeAsync(0)
    expect(call).toHaveBeenCalledTimes(3)
    expect(call.mock.calls.slice(1)).toEqual(
      Array.from({ length: 2 }, () => [
        'host.v1.result',
        { chat_id: 'sample-chat', op_id: 'sample-operation' },
      ])
    )
    lifetime.abort()
    await rejected
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    lifetime.abort()
    vi.useRealTimers()
  }
})
