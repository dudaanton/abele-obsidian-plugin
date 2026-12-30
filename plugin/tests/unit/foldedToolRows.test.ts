import { textRanges } from '@/ai/chatFindDom'
import { expect, it } from 'vitest'
import { foldedToolLine, toolChangeText, toolResultText } from '@/ai/toolLine'
import { callLabel, foldedCalls, runSummary } from '@/ai/toolRuns'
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

it('renders host command output in node order without duplicating stream summaries', () => {
  const result = JSON.stringify({
    cwd: '/sample',
    run_id: 'sample-run',
    state: 'exited',
    exit_code: 0,
    signal: null,
    chunks: [
      { stream: 'stdout', text: 'sample-first\n' },
      { stream: 'stderr', text: 'sample-second\n' },
      { stream: 'stdout', text: 'sample-third\n' },
    ],
    stdout: 'sample-first\nsample-third\n',
    stderr: 'sample-second\n',
    next: 3,
    truncated: false,
  })
  expect(toolResultText(result, 'host_command_status')).toContain(
    'sample-first\nsample-second\nsample-third'
  )
  expect(toolResultText(result, 'host_command_status').match(/sample-first/g)).toHaveLength(1)
})

it('uses the script name as the label or the purpose tooltip', () => {
  const script = call('1', 'script_sample_report', { input: 'Sample report' })
  expect(callLabel(script)).toBe('Sample report')
  const withPurpose = { ...script, toolParams: { _purpose: 'Summarize measurements' } }
  expect(callLabel(withPurpose)).toBe('Ran')
  expect(callLabel({ ...withPurpose, toolStatus: 'rejected' })).toBe('Ran')
  expect(foldedToolLine(withPurpose)).toMatchObject({
    text: 'Summarize measurements',
    tooltip: 'Sample report',
  })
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

it('shows the justification once and retains the command in the tooltip', () => {
  for (const name of ['node_command_run', 'host_command_run']) {
    expect(
      foldedToolLine(
        call('sample', name, {
          command: 'echo sample',
          justification: 'Check the shell',
        })
      )
    ).toMatchObject({ text: 'Check the shell', tooltip: 'echo sample' })
  }
})

it.each(['/sample/file.txt', 'C:\\sample folder\\file.txt', '\\\\sample-server\\share\\file.txt'])(
  'shows the path of a folded whole-computer edit before its receipt arrives (%s)',
  (path) => {
    expect(
      foldedToolLine({
        ...call('sample', 'host_edit', { node: 'sample-node', path }),
        toolStatus: 'pending',
        toolResult: undefined,
      }).text
    ).toBe(path)
  }
)

it('preserves Windows paths and quoting in the folded command text', () => {
  const command = 'Get-Content "C:\\sample folder\\file.txt", "\\\\sample-server\\share\\file.txt"'
  const line = foldedToolLine(
    call('sample', 'host_command_run', { command, justification: 'Read samples' })
  )
  expect(line.text).toBe('Read samples')
  expect(line.tooltip).toBe(command)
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
  expect(foldedCalls(calls).map((call) => call.id)).toEqual(['0', '3', '4'])
})

it('counts added lines when a new file is written', () => {
  const created = {
    ...call('1', 'Write', { file_path: 'sample.txt' }),
    toolDiff: { old: '', new: 'first\nsecond\n' },
  }
  expect(toolChangeText(created)).toBe('+2 −0')
  expect(toolChangeText({ ...created, toolName: 'create' })).toBe('New file · +2 −0')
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
  expect(toolChangeText(denied)).toBe('')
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

it('hides long structured refusals and links the created note', () => {
  const rejected = {
    ...call('1', 'Write'),
    toolStatus: 'rejected' as const,
    toolResult: JSON.stringify({
      code: 'unauthorized',
      request_id: 'sample-request',
      extra: 'x'.repeat(3000),
    }),
  }
  expect(foldedToolLine(rejected).reason).toBe('failed')
  expect(runSummary([rejected])).toBe('Failed: Write')
  const applied = {
    ...call('2', 'apply_template', { path: 'template.md' }),
    toolResult: 'Created: sample.md',
  }
  expect(foldedToolLine(applied).paths).toEqual(['sample.md'])
})
it('conceals an entire structured flag value', () => {
  expect(
    foldedToolLine(call('1', 'Bash', { argv: ['sample', '--token=two words'] })).text
  ).not.toContain('words')
})

it.each(['git status', 'npm test -- file', 'rg "some words" src', 'git status | head'])(
  'shows the complete command %s',
  (command) => expect(foldedToolLine(call('1', 'Bash', { command })).text).toBe(command)
)

it('shows the main argument for scripts and the full argv for node commands without a purpose', () => {
  expect(foldedToolLine(call('1', 'script_sample_report', { input: 'Sample report' })).text).toBe(
    'Sample report'
  )
  expect(
    foldedToolLine(call('2', 'node_command_run', { argv: ['npm', 'test', '--', 'file'] })).text
  ).toBe('npm test -- file')
})

it('keeps the command available in the tooltip beyond the visible row', () => {
  const command = 'rg ' + 'sample '.repeat(40) + 'src'
  expect(
    foldedToolLine(call('1', 'Bash', { command, description: 'Find the samples' })).tooltip
  ).toBe(command)
})

it.each(['X-Auth-Token', 'API-Key', 'X-Subscription-Token'])(
  'redacts %s in descriptions and refusal reasons',
  (header) => {
    const text = `Check endpoint with ${header}: sample-secret`
    const entry = call('1', 'Bash', { command: 'git status', description: text })
    expect(foldedToolLine(entry).text).toContain('<hidden>')
    expect(foldedToolLine(entry).text).not.toContain('sample-secret')
    expect(
      foldedToolLine({ ...entry, toolStatus: 'rejected', toolResult: text }).reason
    ).not.toContain('sample-secret')
  }
)
