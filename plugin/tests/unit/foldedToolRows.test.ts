import { textRanges } from '@/ai/chatFindDom'
import { expect, it } from 'vitest'
import { foldedToolLine, toolChangeText } from '@/ai/toolLine'
import { foldedCalls } from '@/ai/toolRuns'
import { findInMessages } from '@/ai/chatFind'
import type { ChatMessage } from '@/ai/types'

const call = (
  id: string,
  toolName: string,
  toolParams: Record<string, unknown> = {}
): ChatMessage => ({
  id,
  role: 'tool-call',
  content: '',
  timestamp: 0,
  toolName,
  toolParams,
  toolStatus: 'approved',
  toolResult: 'ok',
})

it('shows the purpose of a command and retains the command for its tooltip', () => {
  expect(
    foldedToolLine(
      call('1', 'Bash', {
        command: 'npm test',
        description: 'Check the parser',
      })
    )
  ).toMatchObject({ text: 'Check the parser', tooltip: 'npm test' })
})

it('uses the query instead of a file filter', () => {
  expect(
    foldedToolLine(
      call('1', 'Grep', {
        pattern: 'sample query',
        path: 'src',
      })
    ).text
  ).toBe('sample query')
})

it('keeps an active call visible in a long run', () => {
  const calls = Array.from({ length: 5 }, (_, i) => call(String(i), 'Read'))
  calls[0].toolResult = undefined
  expect(foldedCalls(calls).map(({ call }) => call.id)).toEqual(['0', '3', '4'])
})

it('sums only consecutive edits to the same file', () => {
  const first = {
    ...call('1', 'Edit', { file_path: 'sample.ts' }),
    toolDiff: { old: 'a', new: 'b' },
  }
  const second = { ...first, id: '2', toolDiff: { old: 'b', new: 'c' } }
  const third = { ...first, id: '3', toolParams: { file_path: 'other.ts' } }
  const rows = foldedCalls([first, second, third])
  expect(rows.map(({ call }) => call.id)).toEqual(['1', '3'])
  expect(toolChangeText(rows[0].edits)).toBe('+2 −2')
})

it('counts added lines when a new file is written', () => {
  const created = {
    ...call('1', 'Write', { file_path: 'sample.txt' }),
    toolDiff: { old: '', new: 'first\nsecond\n' },
  }
  expect(toolChangeText([created])).toBe('New file · +2 −0')
})

it('links only an explicit safe HTTP address and displays a known page title', () => {
  const page = call('1', 'web_fetch', { url: 'https://example.com/guide' })
  page.toolWebPage = { url: 'https://example.com/guide', title: 'Sample guide' }
  expect(foldedToolLine(page)).toMatchObject({
    text: 'Sample guide',
    detail: 'example.com',
    url: 'https://example.com/guide',
  })
  expect(foldedToolLine(call('2', 'fetch', { url: 'file:///sample.md' })).url).toBeUndefined()
  expect(
    foldedToolLine(call('3', 'fetch', { url: 'https://example.com/?token=sample' })).url
  ).toBeUndefined()
  expect(foldedToolLine(call('4', 'custom', { name: 'https://example.com' })).url).toBeUndefined()
})

it('conceals recognizable credentials in the command tooltip', () => {
  const { tooltip } = foldedToolLine(
    call('1', 'Bash', {
      description: 'Check the endpoint',
      command: 'sample --token example',
    })
  )
  expect(tooltip).toBe('sample --token <hidden>')
})

it('indexes the same read range shown by the preview', () => {
  const read = call('1', 'node_read', { path: 'sample.txt', start_line: 12, end_line: 16 })
  expect(foldedToolLine(read).detail).toBe('12–16')
  expect(findInMessages([read], '12–16')).toEqual([
    { messageId: read.id, part: 'tool-preview', nth: 0 },
  ])
})

it('scrubs independent flags and assignments', () => {
  const command = 'API_KEY=example sample --verbose --token example --password=example'
  expect(foldedToolLine(call('1', 'Bash', { command })).text).not.toContain('example')
})

it.each([
  'sample --token "two words"',
  "sample --api-key='two words'",
  'API_KEY="two words" sample',
  'sample -H "Authorization: Bearer two words"',
  'sample -H \'Authorization: "Bearer two words"\'',
  'sample "https://example.com/?token=two%20words"',
  'sample "https://example.com/?%74oken=two%20words"',
])('scrubs quoted credentials in %s', (command) => {
  const { tooltip } = foldedToolLine(call('1', 'Bash', { command, description: 'Sample check' }))
  expect(tooltip).not.toMatch(/two(?: |%20)words/)
})

it('does not link a provider fetch lookalike', () => {
  expect(
    foldedToolLine(call('1', 'mcp__sample__fetch', { url: 'https://example.com' })).url
  ).toBeUndefined()
})

it('omits structured refusal evidence and denied changes', () => {
  const denied: ChatMessage = {
    ...call('1', 'Write', { path: 'sample.txt' }),
    toolStatus: 'rejected',
    toolResult: JSON.stringify({ code: 'unauthorized', request_id: 'sample-request' }),
    toolDiff: { old: '', new: 'sample' },
  }
  expect(foldedToolLine(denied).reason).not.toContain('sample-request')
  expect(toolChangeText([denied])).toBe('')
})

it('keeps edits separate during a turn and across node targets', () => {
  const first: ChatMessage = {
    ...call('1', 'node_edit', { path: 'sample.txt' }),
    toolDiff: { old: 'old', new: 'new' },
    toolNodeTarget: {
      node_id: 'sample-node',
      project_id: 'sample-project',
      target: { kind: 'workspace', workspace_id: 'first' },
    },
  }
  const second = { ...first, id: '2' }
  expect(foldedCalls([first, second], true)).toHaveLength(2)
  expect(foldedCalls([first, second])).toHaveLength(1)
  second.toolNodeTarget = {
    ...first.toolNodeTarget!,
    target: { kind: 'workspace', workspace_id: 'second' },
  }
  expect(foldedCalls([first, second])).toHaveLength(2)
})

it('neither counts nor marks change-count decorations', () => {
  const root = document.createElement('div')
  const count = root.appendChild(document.createElement('span'))
  count.dataset.findExclude = ''
  count.textContent = '+2 −0'
  expect(textRanges(root, '+2 −0')).toEqual([])
  expect(
    findInMessages(
      [
        {
          ...call('1', 'Write', { path: 'sample.txt' }),
          toolDiff: { old: '', new: 'first\nsecond' },
        },
      ],
      '+2 −0'
    )
  ).toEqual([])
})
