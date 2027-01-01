import { h } from 'vue'
import { pictureCallMessages } from '../e2e/helpers/pictureCallMessages'
import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import ChatToolRun from '@/components/ChatToolRun.vue'
import Diff from '@/components/Diff.vue'
import ChatToolFiles from '@/components/chat/ChatToolFiles.vue'
import NodeMessageTree from '@/components/NodeMessageTree.vue'
import AiChatMessage from '@/components/AiChatMessage.vue'
import { toolFilePaths } from '@/ai/toolFiles'
import type { ChatMessage } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { parseChat, serializeChat } from '@/ai/ChatLog'
import { UpdateTranscript } from '@/node/updateTranscript'
import { setup, setupGit } from '../helpers/nodeAgentFixture'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { openNodeToolFile } from '@/node/openToolFile'
import { NodeService } from '@/node/NodeService'
import { openNodeChatResource } from '@/node/nodeChatPlace'
import { openVaultFile } from '@/ai/openChat'
import { toolSummary } from '@/ai/toolLine'
import * as toolRuns from '@/ai/toolRuns'
import { findInMessages } from '@/ai/chatFind'
import { textRanges } from '@/ai/chatFindDom'
import { hostCodeLink } from '@/node/hostCodeLink'
import { NODE_CODE_LINK_OPENER } from '@/node/codeLinkContext'

vi.mock('@/node/nodeChatPlace', () => ({ openNodeChatResource: vi.fn() }))
vi.mock('@/ai/openChat', () => ({ openVaultFile: vi.fn() }))

it('opens a host tool file through the scoped opener and labels it by its file name', async () => {
  const citation = hostCodeLink({ node: 'sample-node', path: '/sample/report.txt' })
  const opener = Object.assign(vi.fn(), { canOpen: vi.fn().mockReturnValue(true) })
  const view = mount(ChatToolFiles, {
    props: { message: call({ toolName: 'host_read', toolPaths: [citation] }), compact: true },
    global: { provide: { [NODE_CODE_LINK_OPENER]: opener } },
  })
  try {
    const link = view.get('[role="link"]')
    expect(link.text()).toBe('report.txt')
    await link.trigger('click')
    expect(opener).toHaveBeenCalledWith(citation)
    opener.canOpen.mockReturnValue(false)
    await link.trigger('click')
    expect(opener).toHaveBeenCalledTimes(1)
  } finally {
    view.unmount()
  }
})

it('reuses folded rows when a node projection streams an unrelated reply', async () => {
  useVault([])
  const calls = Array.from({ length: 4 }, (_, index) =>
    call({ id: String(index), toolName: 'write', toolParams: { path: 'Sample/report.md' } })
  )
  const reply: ChatMessage = { id: 'reply', role: 'assistant', content: '', timestamp: 2 }
  const compute = vi.spyOn(toolRuns, 'foldedCalls')
  const view = mount(NodeMessageTree, {
    props: { messages: [...calls], children: {}, openResource: vi.fn() },
  })
  try {
    expect(view.findAll('.abele-chat-run-row')).toHaveLength(4)
    const before = compute.mock.calls.length
    expect(before).toBeGreaterThan(0)
    await view.setProps({ messages: [...calls, { ...reply, content: 'Sample' }] })
    await view.setProps({ messages: [...calls, { ...reply, content: 'Sample reply' }] })
    expect(view.findAll('.abele-chat-run-row')).toHaveLength(4)
    expect(compute.mock.calls).toHaveLength(before)
  } finally {
    view.unmount()
    compute.mockRestore()
  }
})

it('marks exactly the failure text counted by Find in an opened call', () => {
  useVault([])
  const message = call({
    toolStatus: 'rejected',
    toolResult: '{"code":"sample_unknown","request_id":"sample-request"}',
  })
  const view = mount(AiChatMessage, { props: { message } })
  try {
    const matches = findInMessages([message], 'failed')
    const marks = view
      .findAll('[data-find-part]')
      .flatMap((part) => textRanges(part.element, 'failed'))
    expect(matches).toHaveLength(1)
    expect(marks).toHaveLength(matches.length)
  } finally {
    view.unmount()
  }
})

it.each(['unified', 'split'] as const)('excludes %s diff gutters and signs from Find', (layout) => {
  const toolDiff = { old: '', new: 'alpha\nbeta 2' }
  const view = mount(Diff, {
    props: { textLeft: toolDiff.old, textRight: toolDiff.new, layout },
  })
  try {
    for (const query of ['2', '+']) {
      expect(textRanges(view.element, query)).toHaveLength(
        findInMessages([call({ toolDiff })], query).length
      )
    }
  } finally {
    view.unmount()
  }
})

it('redacts credential headers in the mounted purpose and failure reason', () => {
  const message = call({
    toolName: 'Bash',
    toolStatus: 'rejected',
    toolParams: { command: 'git status', description: 'Check X-Auth-Token: sample-purpose-secret' },
    toolResult: 'Check X-Subscription-Token: sample-result-secret',
  })
  const view = mount(ChatToolRun, { props: { id: message.id, calls: [message], open: false } })
  try {
    expect(view.text()).toContain('X-Auth-Token: <hidden>')
    expect(view.text()).toContain('X-Subscription-Token: <hidden>')
    expect(view.text()).not.toContain('sample-purpose-secret')
    expect(view.text()).not.toContain('sample-result-secret')
  } finally {
    view.unmount()
  }
})

it('keeps refusal evidence and unapplied changes out of a folded write row', () => {
  const denied = call({
    toolName: 'node_write',
    toolStatus: 'rejected',
    toolResult: '{"code":"unauthorized","request_id":"sample-request"}',
    toolDiff: { old: '', new: 'Proposed text' },
  })
  const view = mount(ChatToolRun, { props: { id: denied.id, calls: [denied], open: false } })
  try {
    expect(view.text()).toContain('This connection does not allow that action.')
    expect(view.text()).not.toContain('sample-request')
    expect(view.text()).not.toContain('+1')
  } finally {
    view.unmount()
  }
})

it('keeps provider paths visible across single calls and a folded multi-file run', async () => {
  useVault([])
  const singles = ['read', 'write', 'node_write', 'read'].flatMap((toolName, i) => [
    call({ id: `single-${i}`, toolName, toolParams: { path: `Sample/single-${i}.md` } }),
    { id: `answer-${i}`, role: 'assistant' as const, timestamp: i + 1, content: 'Done.' },
  ])
  const calls = [
    call({ id: 'provider-read', toolName: 'Read', toolParams: {}, toolPath: 'Sample/read.md' }),
    call({ id: 'provider-write', toolPaths: ['Sample/written.md', 'src/second.ts'] }),
    call({ id: 'created', toolName: 'create', toolParams: { path: 'Sample/created.md' } }),
    call({ id: 'repeat', toolPaths: ['Sample/written.md', 'src/second.ts'] }),
    call({ id: 'missing', toolStatus: 'rejected', toolParams: { path: 'Sample/missing.md' } }),
    call({ id: 'no-path', toolStatus: 'rejected', toolParams: {} }),
  ]
  const view = mount(NodeMessageTree, {
    props: { messages: [...singles, ...calls], children: {}, openResource: vi.fn() },
  })
  try {
    expect(
      view.findAll('.abele-chat-tool-files [role="link"]').map((link) => link.attributes('title'))
    ).toEqual([
      ...Array.from({ length: 4 }, (_, i) => `Sample/single-${i}.md`),
      'Sample/written.md',
      'src/second.ts',
      'Sample/missing.md',
    ])
    for (const row of view.findAll('.abele-chat-run > .tree-item-self')) await row.trigger('click')
    expect(
      view.findAll('.abele-chat-run__calls .abele-chat-tool-files [role="link"]')
    ).toHaveLength(11)
  } finally {
    view.unmount()
  }
})

it('keeps command baseline alignment off provider file rows', () => {
  const file = call({ toolName: 'Read', toolPath: 'Sample/read.md' })
  const command = call({ toolName: 'node_command_run' })
  for (const [row, aligned] of [
    [file, false],
    [command, true],
  ] as const) {
    const view = mount(ChatToolRun, { props: { id: row.id, calls: [row], open: false } })
    try {
      expect(view.find('.abele-chat-run_command').exists()).toBe(aligned)
      expect(view.find('.abele-chat-tool-files [role=link]').exists()).toBe(!aligned)
    } finally {
      view.unmount()
    }
  }
})

it('shows the latest three folded writes while retaining the call count', async () => {
  useVault([])
  const paths = ['Sample/alpha.md', 'Sample/beta.md', 'Other/alpha.md']
  const calls = [...paths, ...paths].map((path, i) =>
    call({ id: `write-${i}`, toolName: 'write', toolParams: { path } })
  )
  const open = vi.fn()
  const wrapper = mount(ChatToolRun, {
    props: { id: 'writes', calls, open: false, resourceOpener: open },
  })
  try {
    const row = wrapper.get('.tree-item-self')
    expect(row.get('.abele-tree-item__text').text()).toContain('6')
    const links = wrapper.findAll('[role="link"]')
    expect(links.map((link) => link.text())).toEqual(['alpha', 'beta', 'alpha'])
    expect(links.map((link) => link.attributes('title'))).toEqual(paths)
    await links[2].trigger('click')
    expect(open).toHaveBeenCalledExactlyOnceWith(paths[2])
    expect(wrapper.emitted('update:open')).toBeUndefined()
    await wrapper.setProps({ open: true })
    expect(wrapper.findComponent(ChatToolFiles).exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

const call = (extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'sample-call',
  role: 'tool-call',
  timestamp: 1,
  content: '',
  toolName: 'read',
  toolParams: { path: 'Sample/notes.md' },
  toolStatus: 'approved',
  toolResult: 'Raw sample contents',
  ...extra,
})
it.each(['read', 'write', 'create', 'Read', 'Write', 'edit_file', 'node_read', 'node_write'])(
  'extracts structured paths for %s',
  (toolName) => {
    expect(toolFilePaths(call({ toolName }))).toEqual(['Sample/notes.md'])
  }
)
it('keeps all provider paths without duplicates or prose guesses', () => {
  expect(toolFilePaths(call({ toolPaths: ['src/one.ts', 'src/two.ts', 'src/one.ts'] }))).toEqual([
    'src/one.ts',
    'src/two.ts',
  ])
  expect(
    toolFilePaths(call({ toolName: 'Bash', toolParams: { command: 'cat sample.md' } }))
  ).toEqual([])
  expect(toolFilePaths(call({ toolParams: { path: { bogus: true } } }))).toEqual([])
  expect(toolFilePaths(call({ toolParams: {}, toolResult: 'Read sample.md' }))).toEqual([])
})

it.each(['read', 'write', 'create', 'Read', 'Write', 'node_read', 'node_write'])(
  'places a folded single %s path inside the action row',
  async (toolName) => {
    useVault([])
    const path = 'Sample/' + 'long-folder/'.repeat(25) + 'sample.md'
    const open = vi.fn()
    const wrapper = mount(ChatToolRun, {
      props: {
        id: 'single',
        calls: [call({ toolName, toolParams: { path } })],
        open: false,
        resourceOpener: open,
      },
    })
    try {
      const link = wrapper.get('.tree-item-self').get('[role="link"]')
      expect(link.text()).toBe('sample')
      expect(link.attributes('title')).toBe(path)
      await link.trigger('keydown', { key: 'Enter' })
      expect(open).toHaveBeenCalledExactlyOnceWith(path)
      expect(wrapper.emitted('update:open')).toBeUndefined()
      expect(wrapper.findAll('[role="link"]')).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  }
)

it('keeps a completed node replacement linked when its run folds', () => {
  useVault([])
  const message = call({ toolName: 'node_replace', toolParams: { path: 'src/sample.ts' } })
  const wrapper = mount(ChatToolRun, {
    props: { id: 'replacement', calls: [message], open: false, resourceOpener: vi.fn() },
  })
  try {
    expect(wrapper.get('[role="link"]').text()).toBe('sample.ts')
  } finally {
    wrapper.unmount()
  }
})

it('does not reserve summary width when a failed read has no path or summary', () => {
  useVault([])
  const wrapper = mount(AiChatMessage, {
    props: { message: call({ toolParams: {}, toolStatus: 'rejected' }) },
  })
  try {
    expect(wrapper.get('.abele-chat-msg__tool-name').text()).toBe('Read')
    expect(wrapper.find('.abele-chat-msg__tool-summary').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('captures the resolved Git worktree before saving a file link', async () => {
  const { session, factory } = setupGit()
  const { createNodeAgentTools } = await import('@/ai/tools/node/agent')
  const snapshots: unknown[] = []
  await createNodeAgentTools(factory)
    .find((tool) => tool.name === 'node_read')!
    .execute(
      'sample-root-read',
      {
        node: 'sample-node',
        project: 'sample-project',
        workspace: 'sample-workspace',
        target_kind: 'workspace',
        path: 'sample.txt',
      },
      undefined,
      {
        session,
        interactive: true,
        onNodeFileTarget: (target) => snapshots.push(structuredClone(target)),
      } as unknown as import('@/ai/toolContext').ToolContext
    )
  expect(snapshots).toEqual([
    {
      node_id: 'sample-node',
      project_id: 'sample-project',
      target: { kind: 'worktree', worktree_id: 'sample-tree' },
    },
  ])
})

it('indexes the same full paths that the tool line shows', () => {
  const path = 'Sample/' + 'long-folder/'.repeat(25) + 'sample.md'
  expect(toolSummary(call({ toolParams: { path, description: 'A generic description' } }))).toBe(
    path
  )
  expect(toolSummary(call({ toolPaths: ['src/one.ts', 'src/two.ts'] }))).toBe(
    'src/one.ts src/two.ts'
  )
})
it('keeps paths outside folded raw details and opens the remote context by keyboard', async () => {
  useVault([])
  const open = vi.fn()
  const message = call({ toolPaths: ['src/one.ts', 'src/two.ts'] })
  const wrapper = mount(ChatToolRun, {
    props: { id: 'run', calls: [message], open: false, resourceOpener: open },
    slots: { default: 'RAW DETAILS' },
  })
  try {
    expect(wrapper.findAll('[role="link"]').map((a) => a.text())).toEqual(['one.ts', 'two.ts'])
    await wrapper.findAll('[role="link"]')[1].trigger('keydown', { key: 'Enter' })
    expect(open).toHaveBeenCalledWith('src/two.ts')
    await wrapper.setProps({ open: true })
    expect(wrapper.findComponent(ChatToolFiles).exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})
it('shows full long and failed paths and leaves missing paths empty', () => {
  useVault([])
  const path = 'Sample/' + 'long-folder/'.repeat(25) + 'missing.md'
  const wrapper = mount(ChatToolFiles, {
    props: { message: call({ toolStatus: 'rejected', toolParams: { path } }) },
  })
  try {
    expect(wrapper.get('[role="link"]').text()).toBe(path)
    expect(wrapper.text()).not.toContain('Raw sample contents')
  } finally {
    wrapper.unmount()
  }
  const missing = mount(ChatToolFiles, { props: { message: call({ toolParams: {} }) } })
  expect(missing.find('[role="link"]').exists()).toBe(false)
  missing.unmount()
})

it('opens vault paths locally and never resolves an old node call as a coincident vault file', async () => {
  useVault([{ path: 'Sample/notes.md', raw: 'Sample local content' }])
  vi.mocked(openVaultFile).mockClear()
  const local = mount(ChatToolFiles, { props: { message: call() } })
  const remote = mount(ChatToolFiles, { props: { message: call({ toolName: 'node_read' }) } })
  try {
    await local.get('[role="link"]').trigger('click')
    expect(openVaultFile).toHaveBeenCalledExactlyOnceWith('Sample/notes.md')
    vi.mocked(openVaultFile).mockClear()
    expect(remote.get('[role="link"]').attributes('aria-disabled')).toBe('true')
    await remote.get('[role="link"]').trigger('click')
    expect(openVaultFile).not.toHaveBeenCalled()
  } finally {
    local.unmount()
    remote.unmount()
  }
})

it('retains every provider location through live updates and journal replay', () => {
  const replay = () => {
    const messages = new Map<string, ChatMessage>()
    const transcript = new UpdateTranscript(
      (id, role) => {
        if (!messages.has(id)) messages.set(id, call({ id, role, toolParams: {} }))
        return messages.get(id)!
      },
      { context: vi.fn(), compactionUpdate: vi.fn(), summary: vi.fn() }
    )
    transcript.apply(
      {
        kind: 'tool_call',
        tool_call_id: 'files',
        tool_kind: 'edit',
        title: 'Edit files',
        status: 'in_progress',
        locations: [{ path: 'src/one.ts' }, { path: 'src/two.ts' }],
      },
      'codex',
      'run',
      1
    )
    expect(toolFilePaths([...messages.values()][0])).toEqual(['src/one.ts', 'src/two.ts'])
    transcript.apply(
      {
        kind: 'tool_call_update',
        tool_call_id: 'files',
        status: 'completed',
        content: [{ type: 'content', text: 'Done' }],
      },
      'codex',
      'run',
      2
    )
    const completed = structuredClone([...messages.values()][0])
    transcript.apply(
      { kind: 'tool_call_update', tool_call_id: 'files', locations: [] },
      'codex',
      'run',
      3
    )
    expect(toolFilePaths([...messages.values()][0])).toEqual([])
    return completed
  }
  expect(toolFilePaths(replay())).toEqual(toolFilePaths(replay()))
})

it('persists the executed node identity and opens only that remote place', async () => {
  const { session, factory } = setup()
  const { createNodeAgentTools } = await import('@/ai/tools/node/agent')
  const reported = vi.fn()
  await createNodeAgentTools(factory)
    .find((tool) => tool.name === 'node_read')!
    .execute(
      'sample-call',
      {
        node: 'sample-node',
        project: 'sample-project',
        workspace: 'sample-workspace',
        target_kind: 'workspace',
        path: 'sample.txt',
      },
      undefined,
      {
        session,
        onNodeFileTarget: reported,
        interactive: true,
      } as unknown as import('@/ai/toolContext').ToolContext
    )
  const target = reported.mock.calls[0][0]
  expect(target).toEqual({
    node_id: 'sample-node',
    project_id: 'sample-project',
    target: { kind: 'workspace', workspace_id: 'sample-workspace' },
  })
  const message = call({ toolName: 'node_read', toolNodeTarget: target })
  const saved = serializeChat({
    metadata: {
      type: 'abele-chat',
      title: 'Sample',
      created: '2026-01-01',
      providerId: 'sample',
      modelId: 'sample',
    },
    messages: [message],
    internalMessages: [],
  })
  expect(parseChat(saved).messages[0].toolNodeTarget).toEqual(target)
  vi.spyOn(NodeService, 'getInstance').mockReturnValue({
    nodes: { value: [{ id: 'sample-registration', expectedNodeId: 'sample-node' }] },
  } as unknown as NodeService)
  try {
    await openNodeToolFile('Sample/notes.md', target)
    expect(openNodeChatResource).toHaveBeenCalledWith('Sample/notes.md', {
      nodeId: 'sample-node',
      registrationId: 'sample-registration',
      projectId: 'sample-project',
      kind: 'workspace',
      id: 'sample-workspace',
    })
    vi.mocked(openNodeChatResource).mockClear()
    vi.mocked(NodeService.getInstance).mockReturnValue({
      nodes: { value: [] },
    } as unknown as NodeService)
    await expect(openNodeToolFile('Sample/notes.md', target)).rejects.toEqual(
      new UiError(uiMessage('streamB.nodeUnavailable.14c28f'))
    )
    expect(openNodeChatResource).not.toHaveBeenCalled()
  } finally {
    vi.restoreAllMocks()
  }
})

it('links image sources and folds the fourth source into the count', () => {
  useVault([])
  const message = call({
    toolName: 'edit_image',
    toolParams: {
      source: ['Images/Blue sky.png', 'Images/Hill.webp', 'Images/Lake.png', 'Images/Tree.png'],
    },
  })
  const folded = mount(ChatToolRun, { props: { id: 'pictures', calls: [message], open: false } })
  expect(folded.findAll('[role="link"]').map((link) => link.text())).toEqual([
    'Blue sky.png',
    'Hill.webp',
    'Lake.png',
  ])
  expect(folded.text()).toContain('+1')
  folded.unmount()
  const expanded = mount(AiChatMessage, { props: { message } })
  expect(expanded.findAll('[role="link"]')).toHaveLength(4)
  expanded.unmount()
})

it.each([
  ['', []],
  ['["Images/Pine ridge.png", "Images/Riv', []],
  ['["Images/Pine ridge.png"]', ['Images/Pine ridge.png']],
  [[], []],
  [
    ['Images/Pine ridge.png', 'https://example.test/river.webp'],
    ['Images/Pine ridge.png', 'https://example.test/river.webp'],
  ],
])('renders only complete file targets for %j', (source, paths) => {
  useVault([])
  const message = call({ toolName: 'edit_image', toolParams: { source } })
  expect(toolFilePaths(message)).toEqual(paths)
  const view = mount(AiChatMessage, { props: { message, detailsInitiallyOpen: true } })
  expect(view.findAll('[role="link"]').map((link) => link.attributes('title'))).toEqual(paths)
  if (paths.length) {
    expect(view.find('[data-find-part="params"]').exists()).toBe(false)
  } else {
    expect(JSON.parse(view.get('[data-find-part="params"]').text())).toEqual({ source })
  }
  view.unmount()
})

it('renders an isolated five-picture run with three folded links and five expanded links', async () => {
  useVault([])
  const source = ['Cloud.png', 'Pine.webp', 'River.png', 'Sky.jpg', 'Bridge.png']
  const messages = pictureCallMessages('running', source, 0)
  const block = toolRuns
    .chatBlocks([call(), ...messages])
    .find((item) => item.kind === 'run' && item.id === 'picture-running')
  if (block?.kind !== 'run') throw new Error('Expected a standalone picture run after a tool call')
  const view = mount(ChatToolRun, {
    props: { id: block.id, calls: block.calls, open: false },
    slots: { default: () => h(AiChatMessage, { message: block.calls[0] }) },
  })
  try {
    expect(view.get('[data-run-ids="picture-running"]').findAll('[role="link"]')).toHaveLength(3)
    expect(view.get('.abele-chat-tool-files__more').text()).toBe('+2')
    await view.get('.tree-item-self').trigger('click')
    expect(view.emitted('update:open')).toEqual([[true]])
    await view.setProps({ open: true })
    expect(
      view.get('[data-run-ids="picture-running"] .abele-chat-run__calls').findAll('[role="link"]')
    ).toHaveLength(5)
  } finally {
    view.unmount()
  }
})
