import { followFolderRun } from '@/node/followFolderRun'
import { afterEach, expect, it, vi } from 'vitest'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import type { AgentTool } from '@/ai/client'
import { useVault } from '../helpers/testEnv'
import { DelegateRun } from '@/ai/DelegateRun'
import { deferred } from '../helpers/deferred'
import { createQuestionsTool } from '@/ai/tools/QuestionsTool'

// The model here calls its tools by name: these agents are offered every tool at once, as
// sections are not what is tested (`toolGroups.test.ts` covers them).

const sessions: ChatSession[] = []
afterEach(() => {
  sessions.forEach((session) => session.destroy())
  sessions.length = 0
  ChatService.getInstance().destroy()
  vi.restoreAllMocks()
})

it('settles a questionnaire when its executing turn is stopped', async () => {
  useVault([])
  AbeleConfig.getInstance().applySettings(undefined)
  const session = new ChatSession(ChatService.getInstance())
  sessions.push(session)
  const controller = new AbortController()
  const pending = createQuestionsTool(session).execute(
    'sample-question',
    { questions: [{ question: 'Sample choice?', options: ['one', 'two'] }] },
    controller.signal
  )
  try {
    expect(session.pendingQuestions.value !== null).toBe(true)
    controller.abort()
    expect(session.pendingQuestions.value).toBeNull()
  } finally {
    session.abortQuestions()
    await pending
  }
})

it('asks in the executing chat even when another chat is in front', async () => {
  useVault([])
  const config = AbeleConfig.getInstance()
  config.applySettings(undefined)
  config.ai = { ...DEFAULT_AI_SETTINGS, agents: [], defaultAgentId: '' }
  const registry = AgentRegistry.getInstance()
  const agent = registry.create({
    toolDiscovery: 'all-at-once',
    name: 'Sample helper',
    toolModes: { questions: 'auto' },
    permissionMode: 'allow-all',
  })
  registry.setDefault(agent.id)
  const service = ChatService.getInstance()
  const owner = new ChatSession(service)
  const visible = new ChatSession(service)
  sessions.push(owner, visible)
  ;(service as unknown as { sessions: Map<string, ChatSession> }).sessions.set(visible.id, visible)
  service.activeTabId.value = visible.id
  const asked = vi.spyOn(owner, 'askQuestions').mockResolvedValue(['blue'])
  const other = vi.spyOn(visible, 'askQuestions').mockResolvedValue(['red'])
  const tools = (owner as unknown as { getTools(): AgentTool[] }).getTools()
  const question = tools.find((tool) => tool.name === 'questions')!
  await question.execute('sample-question', {
    questions: [{ question: 'Colour?', options: ['blue', 'red'] }],
  })
  expect(asked).toHaveBeenCalledOnce()
  expect(other).not.toHaveBeenCalled()
})

it('keeps a delegation attached to its caller while a second tool is running', async () => {
  useVault([])
  const config = AbeleConfig.getInstance()
  config.applySettings(undefined)
  config.ai = { ...DEFAULT_AI_SETTINGS, agents: [], defaultAgentId: '' }
  const registry = AgentRegistry.getInstance()
  const agent = registry.create({
    toolDiscovery: 'all-at-once',
    name: 'Sample coordinator',
    toolModes: { delegate: 'auto' },
    maxDelegateDepth: 1,
  })
  registry.setDefault(agent.id)
  const target = registry.create({ toolDiscovery: 'all-at-once', name: 'Sample worker' })
  const service = ChatService.getInstance()
  const owner = new ChatSession(service)
  const other = new ChatSession(service)
  sessions.push(owner, other)
  const parents: string[] = []
  vi.spyOn(DelegateRun.prototype, 'run').mockImplementation(async function () {
    parents.push((this as unknown as { options: { parent: ChatSession } }).options.parent.id)
    return {
      runId: 'sample-run',
      branches: [{ item: 'sample', status: 'done', messages: [], result: 'Done' }],
    }
  })
  const tools = (owner as unknown as { getTools(): AgentTool[] }).getTools()
  const gate = deferred<void>()
  const otherTools = (
    other as unknown as { wrapToolsForSession(tools: AgentTool[]): AgentTool[] }
  ).wrapToolsForSession([
    {
      name: 'sample',
      label: 'Sample',
      description: '',
      parameters: {},
      execute: async () => {
        await gate.promise
        return { content: [] }
      },
    },
  ])
  const delegated = tools
    .find((tool) => tool.name === 'delegate')!
    .execute('sample-call', { agent: target.id, task: 'Read sample' })
  const concurrent = otherTools[0].execute('other-call', {})
  try {
    await delegated
    expect(parents).toEqual([owner.id])
  } finally {
    gate.resolve()
    await concurrent
  }
})

it('keeps a minute of quiet folder command progress out of the transcript and save path', async () => {
  useVault([])
  AbeleConfig.getInstance().applySettings(undefined)
  const session = new ChatSession(ChatService.getInstance())
  sessions.push(session)
  vi.spyOn(session, 'getToolMode').mockReturnValue('auto')
  vi.spyOn(session, 'nodeScopeIdentity', 'get').mockReturnValue('sample-chat')
  session.transcript.appendChatMessage({
    id: 'sample-row',
    role: 'tool-call',
    toolName: 'node_command_run',
    toolCallId: 'sample-call',
    timestamp: 1,
    content: '',
  })
  session.transcript.updateVisibleMessages()
  const original = session.messages.value
  const update = vi.spyOn(session.transcript, 'updateChatMessage')
  const save = vi.spyOn(session, 'markDirty')
  const [tool] = session.wrapToolsForSession([
    {
      name: 'node_command_run',
      label: 'Sample command',
      description: 'Sample command',
      parameters: {},
      async execute(_id, _params, _signal, context) {
        const completed = deferred<void>()
        let pages = 0
        await followFolderRun(
          completed.promise,
          {
            call: vi.fn(async () => {
              if (++pages === 60) completed.resolve()
              return {
                run_id: 'sample-run',
                next: 0,
                chunks: [],
                state: pages < 60 ? 'running' : 'exited',
              }
            }),
          },
          'sample-chat',
          'sample-run',
          () => {},
          context!.onNodeCommandProgress!
        )
        expect(pages).toBe(61)
        return { content: [{ type: 'text', text: 'done' }] }
      },
    },
  ])
  await tool.execute('sample-call', {})
  expect(update).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  expect(session.messages.value).toBe(original)
})
