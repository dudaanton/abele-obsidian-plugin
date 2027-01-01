import { hostToolDefinitions } from '@/ai/tools/node/hostContract'
import { codeToolDescriptions } from '@/ai/tools'
import { indexChatNavigation } from '@/ai/chatNavigationIndex'
import { attachHostRunControl, attachHostRunObservation } from '@/ai/tools/node/hostRunControls'
import { computed } from 'vue'
import { obsidianCallMessage } from '@/node/obsidianPresentation'
import { catalogs as testCatalogs } from '@/i18n/catalogs'
import { afterEach, describe, expect, it } from 'vitest'
import { initializeLocale } from '@/i18n'
import {
  KIND_ICON,
  chatBlocks,
  foldedCalls,
  ownLine,
  runKind,
  runState,
  runSummary,
  toolKind,
} from '@/ai/toolRuns'
import type { ChatMessage } from '@/ai/types'
import { readableToolName } from '@/ai/toolLine'

it('keeps folded headers cached while a live command prints more output', () => {
  const rows = Array.from({ length: 5 }, () => call('host_command_run', { toolResult: 'accepted' }))
  const control = { startedAt: 1, stop: async () => {} }
  attachHostRunObservation(rows[0], { control, output: 'first' })
  const headers = computed(() => foldedCalls(rows))
  const first = headers.value
  attachHostRunObservation(rows[0], { control, output: 'more' })
  expect(headers.value).toBe(first)
  attachHostRunObservation(rows[0], { output: 'done' })
  expect(headers.value).not.toContain(rows[0])
})

it('describes uncertainty in a collapsed tool failure', () => {
  expect(
    runSummary([
      call('mcp__abele_debugger__debug_launch', {
        toolStatus: 'rejected',
        toolResult: JSON.stringify({ outcome: 'outcome_unknown', code: 'outcome_unknown' }),
      }),
    ])
  ).toContain('Execution outcome unknown')
})

it('keeps structured refusal evidence out of the collapsed tool line', () => {
  const text = runSummary([
    call('mcp__abele_debugger__debug_status', {
      toolStatus: 'rejected',
      toolResult: JSON.stringify({
        outcome: 'rejected',
        code: 'unauthorized',
        request_id: 'sample-request',
      }),
    }),
  ])
  expect(text).not.toContain('{')
  expect(text).not.toContain('sample-request')
  expect(text).toMatch(/^Failed:/)
  expect(text).toContain('Debugger: status')
})

it('uses human names for short vault tool identifiers', () => {
  expect(readableToolName('mv')).toBe('Move file')
  expect(readableToolName('rm')).toBe('Delete file')
  expect(readableToolName('ls')).toBe('List files')
  expect(toolKind('ls')).toBe('search')
})

let n = 0
it('keeps stopped calls neutral while real failures remain failed', () => {
  expect(runState([call('read', { toolStatus: 'rejected', toolExecution: 'interrupted' })])).toBe(
    'done'
  )
  expect(
    runState([
      call('edit', { toolStatus: 'rejected', toolExecution: 'not-run', toolResult: undefined }),
    ])
  ).toBe('done')
  expect(runState([call('read', { toolStatus: 'rejected', toolResult: 'Read failed' })])).toBe(
    'failed'
  )
})
it('recognizes saved default denials from before execution markers were recorded', () => {
  expect(
    runSummary([call('mv', { toolStatus: 'rejected', toolResult: 'User rejected this action' })])
  ).toMatch(/^Denied:/)
})
it('does not describe interrupted or unstarted calls as tool failures', () => {
  expect(
    runSummary([
      call('edit', { toolStatus: 'rejected', toolExecution: 'interrupted', toolResult: undefined }),
    ])
  ).toBe('Interrupted: Edit')
  expect(
    runSummary([
      call('edit', { toolStatus: 'rejected', toolExecution: 'not-run', toolResult: undefined }),
    ])
  ).toBe('Not run: Edit')
})
it('keeps adjacent successful actions counted beside a denied action', () => {
  expect(
    runSummary([
      call('edit'),
      call('create'),
      call('mv', {
        toolStatus: 'rejected',
        toolExecution: 'not-run',
        toolResult: 'User rejected this action',
      }),
    ])
  ).toMatch(/^Wrote 2 · Denied:/)
})
it('does not describe a denied move as a completed write', () => {
  expect(
    runSummary([
      call('mv', {
        toolStatus: 'rejected',
        toolExecution: 'not-run',
        toolResult: 'User rejected this action',
      }),
    ])
  ).toContain('Denied')
  expect(
    runSummary([call('mv', { toolStatus: 'rejected', toolResult: 'Destination unavailable' })])
  ).toContain('failed')
})
afterEach(() => initializeLocale('en', testCatalogs['en' as keyof typeof testCatalogs]))
const call = (toolName: string, extra: Partial<ChatMessage> = {}): ChatMessage =>
  ({
    id: `c${++n}`,
    role: 'tool-call',
    content: '',
    timestamp: n,
    toolName,
    toolStatus: 'approved',
    toolResult: 'ok',
    ...extra,
  }) as ChatMessage
const say = (role: 'user' | 'assistant', content: string): ChatMessage =>
  ({ id: `m${++n}`, role, content, timestamp: n }) as ChatMessage

it('translates run status summaries without changing tool identities or their content', () => {
  initializeLocale('ru', testCatalogs['ru' as keyof typeof testCatalogs])
  const pending = call('run_command', {
    toolStatus: 'pending',
    content: 'Sample command {literal}',
  })
  const original = JSON.stringify(pending)
  expect(runSummary([pending])).toBe('Запрошено выполнение')
  expect(runSummary([call('read', { toolResult: undefined })])).toBe('Чтение')
  expect(runSummary([call('read'), call('read')])).toBe('Прочитано 2')
  expect(JSON.stringify(pending)).toBe(original)
})

describe('the kind of work a tool does', () => {
  it('is read from its name', () => {
    expect(toolKind('web_search')).toBe('search')
    expect(toolKind('read_note')).toBe('read')
    expect(toolKind('write_file')).toBe('write')
    expect(toolKind('rm')).toBe('delete')
    expect(toolKind('mv')).toBe('move')
    expect(toolKind('sample_tool')).toBe('other')
    expect(toolKind('delete_note')).toBe('delete')
    expect(toolKind('run_command')).toBe('run')
    expect(toolKind(undefined)).toBe('other')
  })
})

describe('a run of calls', () => {
  it('is told by its kinds in the order they came, with counts', () => {
    const calls = [call('web_search'), call('web_search'), call('read_note')]
    expect(runSummary(calls)).toBe('Searched 2 · Read')
    expect(runKind(calls)).toBe('search')
  })

  it('uses the latest of the most frequent kinds when their counts tie', () => {
    expect(
      runKind([call('read'), call('read'), call('web_search'), call('web_search'), call('write')])
    ).toBe('search')
  })

  it('does not describe an unapproved call as completed work', () => {
    expect(
      runSummary([
        call('read'),
        call('run_command', { toolStatus: 'pending', toolResult: undefined }),
      ])
    ).toBe('Read · Run requested')
  })

  it('says the kind still under way as going on', () => {
    const calls = [call('web_search'), call('read_note', { toolResult: undefined })]
    expect(runSummary(calls)).toBe('Searched · Reading')
    expect(runState(calls)).toBe('running')
  })

  it('is failed when anything in it was refused, before waiting or running', () => {
    expect(
      runState([
        call('write_file', { toolStatus: 'pending', toolResult: undefined }),
        call('run_command', { toolStatus: 'rejected' }),
      ])
    ).toBe('failed')
    expect(runState([call('write_file', { toolStatus: 'pending', toolResult: undefined })])).toBe(
      'waiting'
    )
    expect(runState([call('read_note')])).toBe('done')
  })
})

describe('a chat as drawn', () => {
  it('folds calls in a row, and the results that answer them, into one run', () => {
    const q = say('user', 'Find it')
    const a = call('web_search')
    const result = { ...say('assistant', ''), role: 'tool-result' } as ChatMessage
    const b = call('read_note')
    const answer = say('assistant', 'Here')
    const blocks = chatBlocks([q, a, result, b, answer])
    expect(blocks.map((x) => x.kind)).toEqual(['message', 'run', 'message'])
    const run = blocks[1]
    expect(run.kind === 'run' && run.calls).toEqual([a, b])
    expect(run.kind === 'run' && run.messages).toEqual([a, result, b])
    expect(run.kind === 'run' && run.id).toBe(a.id)
  })

  it('starts a new run after anything said between calls', () => {
    const blocks = chatBlocks([call('web_search'), say('assistant', 'Next'), call('read_note')])
    expect(blocks.map((x) => x.kind)).toEqual(['run', 'message', 'run'])
  })

  it('gives a helper agent a line of its own, closing the run before it', () => {
    const before = call('web_search')
    const delegate = call('delegate', {
      subAgentRun: {
        runId: 'r1',
        agentId: 'a1',
        agentName: 'Worker',
        path: 'Runs/r1.abchat',
        status: 'running',
        branchCount: 1,
      },
    })
    const after = call('read_note')
    const blocks = chatBlocks([before, delegate, after])
    expect(blocks.map((x) => x.kind)).toEqual(['run', 'message', 'run'])
    expect(blocks[0].kind === 'run' && blocks[0].calls).toEqual([before])
    expect(blocks[1].kind === 'message' && blocks[1].message).toBe(delegate)
    expect(blocks[2].kind === 'run' && blocks[2].calls).toEqual([after])
  })

  it('gives a proposed change to a reply a line of its own', () => {
    const proposal = call('propose_reply_change', {
      replyProposal: { id: 'p', status: 'pending' } as ChatMessage['replyProposal'],
    })
    expect(ownLine(proposal)).toBe(true)
    expect(ownLine(call('web_search'))).toBe(false)
    expect(ownLine(say('assistant', 'Plain'))).toBe(false)
    expect(chatBlocks([call('web_search'), proposal]).map((x) => x.kind)).toEqual([
      'run',
      'message',
    ])
  })
})

it.each([
  ['awaiting_approval', 'Asked to rename chat'],
  ['executing', 'Renaming chat'],
  ['succeeded', 'Renamed chat'],
  ['failed', 'Rename chat'],
])('uses chat rename wording and a pencil for a node invocation in state %s', (state, words) => {
  const message = obsidianCallMessage(
    {
      invocation_id: 'sample',
      tool_name: 'rename_chat',
      arguments: { title: 'Sample title' },
      state,
      result: { content: [{ type: 'text', text: 'Sample result' }] },
    },
    0
  )!
  expect(KIND_ICON[runKind([message])]).toBe('pencil')
  expect(runSummary([message])).toContain(words)
})

it('keeps every live command visible in a folded group', () => {
  const live = Array.from({ length: 4 }, () =>
    call('host_command_run', { toolStatus: 'approved', toolResult: 'accepted' })
  )
  for (const row of live) attachHostRunControl(row, { startedAt: 1, stop: async () => {} })
  const finished = Array.from({ length: 3 }, () => call('read', { toolResult: 'done' }))
  expect(foldedCalls([...live, ...finished])).toEqual([...live, ...finished])
})

it('does not inspect host operations in a 3000-message ordinary transcript', () => {
  let reads = 0
  const ordinary = Array.from({ length: 3000 }, () => ({
    ...call('read'),
    get hostOperation() {
      reads++
      return undefined
    },
  }))
  expect(indexChatNavigation(ordinary, ordinary).hasHostRuns).toBe(false)
  expect(reads).toBe(0)
})

it('keeps a recent live row beside an older waiting row', () => {
  const waiting = call('read', { toolStatus: 'pending' })
  const live = call('host_command_run', { toolResult: 'accepted' })
  attachHostRunControl(live, { startedAt: 1, stop: async () => {} })
  const finished = Array.from({ length: 2 }, () => call('read', { toolResult: 'done' }))
  expect(foldedCalls([waiting, live, ...finished])).toEqual([waiting, live, ...finished])
})

it('counts drawings and image edits independently', () => {
  expect(runSummary([call('generate_image'), call('edit_image'), call('edit_image')])).toBe(
    'Drew a picture · Edited a picture 2'
  )
})

it('classifies every built-in tool and the dynamic script tool family', () => {
  const names = [
    ...new Set([
      ...Object.keys(codeToolDescriptions()),
      ...hostToolDefinitions(true).map((tool) => tool.name),
      ...hostToolDefinitions(false).map((tool) => tool.name),
      'script_sample_report',
    ]),
  ].sort()
  expect(Object.fromEntries(names.map((name) => [name, toolKind(name)]))).toMatchSnapshot()
})
