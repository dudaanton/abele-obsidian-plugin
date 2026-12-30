import { computed } from 'vue'
import { expect, it, vi } from 'vitest'
import { ChatTurn } from '@/ai/session/ChatTurn'
import {
  attachHostRunControl,
  attachHostRunObservation,
  hostRunControl,
  hasHostRunControl,
  hostRunObservation,
  hostRunLabel,
  interruptedHostResult,
} from '@/ai/tools/node/hostRunControls'
import type { ChatMessage } from '@/ai/types'
import type { ChatSession } from '@/ai/ChatSession'
import {
  connectHostChatNodes,
  createHostTools,
  restoreHostRuns,
} from '@/ai/tools/node/hostReadTools'
import { nodeAgentHost } from '@/ai/tools/node/owner'
import { messageLine } from '@/ai/log/chatRecords'
import { ChatLogWriter, parseChat, serializeChat } from '@/ai/ChatLog'

vi.mock('@/ai/tools/node/owner', () => ({ nodeAgentHost: vi.fn() }))

it('does not keep queried rows alive after their computed readers are dropped', async () => {
  const { setFlagsFromString } = await import('node:v8')
  const { runInNewContext } = await import('node:vm')
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc') as () => void
  const refs = ['read', 'node_command_run', 'host_command_run'].map((toolName) => {
    const row: ChatMessage = {
      id: toolName,
      role: 'tool-call',
      content: '',
      timestamp: 1,
      toolName,
    }
    if (toolName === 'host_command_run')
      attachHostRunObservation(row, { state: 'exited', output: 'Sample output' })
    const reader = computed(() => [hostRunObservation(row)?.output, hasHostRunControl(row)])
    expect(reader.value[1]).toBe(false)
    return new WeakRef(row)
  })
  for (let attempt = 0; attempt < 5; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    collect()
  }
  expect(refs.map((ref) => ref.deref() === undefined)).toEqual([true, true, true])
})

it('invalidates a computed when the first observation arrives', () => {
  const row: ChatMessage = {
    id: 'sample-call',
    role: 'tool-call',
    content: '',
    timestamp: 1,
    toolName: 'node_command_run',
  }
  const output = computed(() => hostRunObservation(row)?.output)
  const controls = computed(() => hasHostRunControl(row))
  expect(output.value).toBeUndefined()
  expect(controls.value).toBe(false)
  attachHostRunObservation(row, {
    output: 'Sample',
    control: { startedAt: 1, stop: async () => {} },
  })
  expect(output.value).toBe('Sample')
  expect(controls.value).toBe(true)
})

it('restores a run when access arrives on an already-connected node', async () => {
  const row: ChatMessage = {
    id: 'sample-row',
    role: 'tool-call',
    content: '',
    timestamp: 1,
    toolCallId: 'sample-call',
    hostOperation: {
      kind: 'run',
      id: 'sample-operation',
      node: 'sample-node',
      runId: 'sample-run',
    },
  }
  const grant = { kind: 'host', node_id: 'sample-node' }
  const call = vi.fn().mockResolvedValue({
    run_id: 'sample-run',
    state: 'cancelled',
    next: 0,
    chunks: [],
    exit_code: null,
  })
  const requestConnect = vi.fn()
  const client = { connected: true, hostDescription: {}, host: { call } }
  vi.mocked(nodeAgentHost).mockResolvedValue({
    ledger: { approvedEntries: () => [grant] },
    connection: () => ({
      client,
      principal: () => 'sample-principal',
      requestConnect,
    }),
  } as never)
  await connectHostChatNodes({
    chatIdentity: 'sample-chat',
    messages: { value: [row] },
    effectiveNodeScope: [grant],
    transcript: { hostRunRevision: { value: 1 } },
  } as unknown as ChatSession)
  await vi.waitFor(() => expect(hostRunLabel(row)).toBe('chat.stopped'))
  expect(requestConnect).toHaveBeenCalledOnce()
})

it.each([false, true])(
  'releases an originating reservation after a run failure (lost launch: %s)',
  async (lostLaunch) => {
    const rows: ChatMessage[] = [
      {
        id: 'sample-row',
        role: 'tool-call',
        content: '',
        timestamp: 1,
        toolCallId: 'sample-call',
      },
    ]
    const grant = { kind: 'host', node_id: 'sample-node', access: 'run' }
    const run = {
      run_id: 'sample-run',
      cwd: '~',
      state: 'running',
      next: 0,
      chunks: [],
      exit_code: null,
      signal: null,
      stdout: '',
      stderr: '',
      truncated: false,
    }
    const call = vi.fn()
    if (lostLaunch) {
      call.mockRejectedValueOnce(
        Object.assign(new Error('Lost launch reply'), { code: 'outcome_unknown' })
      )
    } else {
      call.mockResolvedValueOnce(run)
    }
    call.mockRejectedValueOnce(new Error('Sample observation failure'))
    call.mockImplementation(async (method: string) =>
      method === 'host.v1.result'
        ? { state: 'done', value: { ...run, state: 'cancelled' } }
        : { ...run, state: 'cancelled' }
    )
    const client = { connected: true, hostDescription: {}, host: { call } }
    vi.mocked(nodeAgentHost).mockResolvedValue({
      ledger: { approvedEntries: () => [grant], guardHost: () => () => {} },
      connection: () => ({ client, principal: () => 'sample-principal' }),
    } as never)
    const session = {
      effectiveNodeScope: [grant],
      chatIdentity: 'sample-chat',
      ensureHostChatId: async () => 'sample-chat',
      conversationVersion: { value: 0 },
      permissionMode: { value: 'allow-all' },
      messages: { value: rows },
      allMessages: { value: rows },
      markDirty: vi.fn(),
      flush: vi.fn(),
      updateChatMessage(
        predicate: (row: ChatMessage) => boolean,
        update: (row: ChatMessage) => ChatMessage
      ) {
        if (predicate(rows[0])) rows[0] = update(rows[0])
      },
    } as unknown as ChatSession
    const tool = createHostTools(session).find(({ name }) => name === 'node_command_run')!
    const result = tool.execute('sample-call', { command: 'echo sample', background: true })
    if (lostLaunch) await expect(result).rejects.toThrow('Sample observation failure')
    else await result
    await vi.waitFor(() => expect(hostRunLabel(rows[0])).toBe('chat.stopped'))
    expect(call.mock.calls.filter(([method]) => method === 'host.v1.run')).toHaveLength(1)
  }
)

it('uses a neutral label when a previously launched run is offline', () => {
  const row: ChatMessage = {
    id: 'sample-row',
    role: 'tool-call',
    content: '',
    timestamp: 1,
    hostOperation: {
      kind: 'run',
      id: 'sample-operation',
      node: 'sample-node',
      runId: 'sample-run',
    },
  }
  attachHostRunObservation(row, { offline: true })
  expect(hostRunLabel(row)).toBe('streamB.runSummary.run.done')
})

it('restores a running command on another device even when another node is unavailable', async () => {
  const saved: ChatMessage = {
    id: 'sample-row',
    role: 'tool-call',
    content: '',
    timestamp: 1,
    toolCallId: 'sample-call',
    toolName: 'host_command_run',
    toolExecution: 'interrupted',
    hostOperation: { kind: 'run', id: 'sample-operation', node: 'sample-node' },
  }
  const rows: ChatMessage[] = [
    {
      ...saved,
      id: 'sample-unavailable',
      hostOperation: { kind: 'run', id: 'sample-other-run', node: 'sample-other-node' },
    },
    JSON.parse(messageLine(saved)),
  ]
  const metadata = { type: 'abele-chat' as const, title: 'Sample chat', created: '2026-01-01' }
  const shared = { metadata, messages: [...rows], internalMessages: [] }
  const original = parseChat(serializeChat(shared))
  const observerWriter = new ChatLogWriter()
  observerWriter.adopt(original)
  const receipt = {
    run_id: 'sample-run',
    cwd: '~',
    state: 'running',
    next: 0,
    chunks: [],
    exit_code: null,
    signal: null,
    stdout: '',
    stderr: '',
    truncated: false,
  }
  const cancelled = { ...receipt, state: 'cancelled' }
  let release!: () => void
  const stopped = new Promise<void>((resolve) => {
    release = resolve
  })
  let receipts = 0
  let reads = 0
  const call = vi.fn(async (method: string, params: { wait_ms?: number }) => {
    if (method === 'host.v1.result') {
      if (++receipts === 1) return { state: 'unknown' }
      if (receipts === 2) return { state: 'pending' }
      return { state: 'done', value: receipt }
    }
    if (method === 'host.v1.cancel') release()
    else if (!params.wait_ms && ++reads === 1) return receipt
    await stopped
    return cancelled
  })
  const client = { host: { call }, connected: false, hostDescription: { shell: '/bin/sh' } }
  let admit!: (ready: boolean) => void
  const admission = new Promise<boolean>((resolve) => (admit = resolve))
  const requestConnect = vi.fn()
  const unavailable = vi.fn()
  vi.mocked(nodeAgentHost).mockResolvedValue({
    ledger: { guardHost: () => () => {}, approvedEntries: () => [{ kind: 'host' }] },
    connection(node: string) {
      if (node !== 'sample-node') {
        unavailable()
        throw Error('Node is offline')
      }
      return {
        client,
        requestConnect,
        waitUntilConnected: () => admission,
        principal: () => 'sample-principal',
        authorizationGeneration: 1,
      }
    },
  } as never)
  const markDirty = vi.fn()
  const ensureHostChatId = vi.fn(async () => 'sample-chat')
  const updateChatMessage = vi.fn()
  const session = {
    chatIdentity: 'sample-chat',
    conversationVersion: { value: 1 },
    messages: { value: rows },
    ensureHostChatId,
    markDirty,
    updateChatMessage,
  } as unknown as ChatSession
  await restoreHostRuns(session)
  expect(ensureHostChatId).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(requestConnect).toHaveBeenCalledOnce())
  expect(call).not.toHaveBeenCalled()
  expect(hostRunControl(rows[1])).toBeUndefined()
  expect(hostRunLabel(rows[1])).toBe('streamB.runSummary.start.running')
  client.connected = true
  admit(true)
  await vi.waitFor(() => expect(hostRunControl(rows[1])).toBeDefined())
  const live = hostRunControl(rows[1])
  const previous = rows.pop()!
  await restoreHostRuns(session)
  await vi.waitFor(() => expect(unavailable).toHaveBeenCalledTimes(2))
  rows.push(JSON.parse(messageLine(previous)))
  await restoreHostRuns(session)
  expect(hostRunControl(rows[1])?.stop).toBe(live?.stop)
  expect(receipts).toBe(3)
  await hostRunControl(rows[1])!.stop()
  await vi.waitFor(() => expect(hostRunObservation(rows[1])?.result).toContain('cancelled'))
  expect(hostRunLabel(rows[1])).toBe('chat.stopped')
  expect(hostRunControl(rows[1])).toBeUndefined()
  expect(markDirty).not.toHaveBeenCalled()
  expect(updateChatMessage).not.toHaveBeenCalled()
  expect(messageLine(rows[1])).toBe(messageLine(saved))
  expect(observerWriter.plan({ ...shared, messages: rows })).toEqual({ kind: 'noop' })
  const originWriter = new ChatLogWriter()
  originWriter.adopt(original)
  const finished = {
    ...shared,
    messages: [rows[0], { ...saved, toolResult: JSON.stringify(cancelled) }],
  }
  const completion = originWriter.plan(finished)
  if (completion.kind !== 'append')
    throw new Error('Expected the originating turn to append its result')
  const completedFile = parseChat(serializeChat(shared) + completion.data)
  const completedWriter = new ChatLogWriter()
  completedWriter.adopt(completedFile)
  expect(
    observerWriter.joinFile(completedFile, rows, [], [], completedWriter)?.messages
  ).toMatchObject(finished.messages)
  expect(call).toHaveBeenCalledWith('host.v1.cancel', {
    chat_id: 'sample-chat',
    run_id: 'sample-run',
  })
  expect(call).toHaveBeenNthCalledWith(1, 'host.v1.result', {
    chat_id: 'sample-chat',
    op_id: 'sample-operation',
  })
  expect(call.mock.calls.every(([method]) => method !== 'host.v1.run')).toBe(true)
  // A new transcript snapshot has only the persisted launch. Its former terminal
  // presentation belongs to the old message, so recover through the node again.
  rows[1] = JSON.parse(messageLine(saved))
  await restoreHostRuns(session)
  await vi.waitFor(() => expect(receipts).toBe(4))
  await vi.waitFor(() => expect(hostRunObservation(rows[1])?.result).toContain('cancelled'))
})

it('retains a terminal receipt even when the agent turn was already interrupted', () => {
  const interrupted: ChatMessage = {
    id: 'sample-row',
    role: 'tool-call',
    content: '',
    timestamp: 1,
    toolCallId: 'sample-call',
    toolName: 'host_command_run',
    toolExecution: 'interrupted',
    hostOperation: { kind: 'run', id: 'sample-operation', node: 'sample-node' },
  }
  const row = interruptedHostResult(interrupted, { state: 'cancelled', exit_code: 130 }, 20)
  const restored = JSON.parse(messageLine(row)) as ChatMessage
  expect(restored.toolExecution).toBeUndefined()
  expect(restored.hostOperation?.terminal).toEqual({
    state: 'cancelled',
    exitCode: 130,
    finishedAt: 20,
  })
  expect(hostRunLabel(restored)).toBe('chat.stopped')
  expect(hostRunControl(restored)).toBeUndefined()
})

it('keeps Stop on a quiet background command after tool completion replaces the row', async () => {
  let row: ChatMessage = {
    id: 'sample-row',
    role: 'tool-call',
    content: '',
    timestamp: 1,
    toolCallId: 'sample-call',
    toolName: 'host_command_run',
  }
  const stop = vi.fn(async () => {})
  attachHostRunControl(row, { startedAt: 1, stop })
  const turn = {
    transcript: {
      updateChatMessage(
        predicate: (row: ChatMessage) => boolean,
        update: (row: ChatMessage) => ChatMessage
      ) {
        if (predicate(row)) row = update(row)
      },
    },
  } as unknown as ChatTurn
  ChatTurn.prototype.handleAgentEvent.call(turn, {
    type: 'tool_end',
    toolName: 'host_command_run',
    toolCallId: 'sample-call',
    result: { content: [{ type: 'text', text: 'running' }], details: {} },
    isError: false,
  })
  expect(hostRunControl(row)?.startedAt).toBe(1)
  await hostRunControl(row)?.stop()
  expect(stop).toHaveBeenCalledOnce()

  row.hostOperation = { kind: 'run', id: 'sample-operation', node: 'sample-node' }
  ChatTurn.prototype.handleAgentEvent.call(turn, {
    type: 'tool_end',
    toolName: 'host_command_run',
    toolCallId: 'sample-call',
    result: {
      content: [{ type: 'text', text: 'sample final receipt' }],
      details: { hostRun: { state: 'exited', exit_code: 3 } },
    },
    isError: false,
  })
  expect(row.hostOperation.terminal).toMatchObject({
    state: 'exited',
    exitCode: 3,
    finishedAt: expect.any(Number),
  })
  expect(row.toolResult).toBe('sample final receipt')
})
