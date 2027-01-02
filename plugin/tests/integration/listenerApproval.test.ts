/**
 * Approving a listener in a chat: the card is asked for only when Allow can start the script,
 * and what it allowed keeps working after a restart. The chats, their files and the background
 * inbox are real; the scripts folder and the model are stood in for.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import type { TFile } from 'obsidian'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { serializeChat } from '@/ai/ChatLog'
import { AgentLoop } from '@/ai/client/AgentLoop'
import type { Message, ToolCallContent } from '@/ai/client'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { DEFAULT_AI_SETTINGS, type AiProvider, type ToolMode } from '@/ai/types'
import type { ToolContext } from '@/ai/toolContext'
import { sha256 } from '@/scripting/ScriptTrust'
import { createScriptTools } from '@/ai/tools/ScriptTool'
import { createBackgroundTaskTool } from '@/ai/tools/BackgroundTaskTools'
import {
  hasRunningListener,
  startVaultBackgroundCommands,
  vaultBackgroundCommands,
} from '@/automations/VaultBackgroundCommands'
import { ScriptService, type ExecuteOptions } from '@/scripting/ScriptService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { useVault } from '../helpers/testEnv'
import type { FakeApp } from '../helpers/fakeVault'

const SCRIPT = 'Scripts/sample-inbox.js'
const TOOL = 'script_sample-inbox'
const provider: AiProvider = {
  id: 'p1',
  name: 'Provider',
  baseUrl: 'http://localhost/v1',
  apiKeyId: 'k',
  models: [{ id: 'big', name: 'Big', contextWindow: 100, maxTokens: 10, supportsReasoning: false }],
}

let app: FakeApp
let stop: () => void
const start = () => (stop = startVaultBackgroundCommands(app as never))
const execute = vi.fn()

async function openChat(name: string, modes: Record<string, ToolMode>): Promise<ChatSession> {
  const path = `AI/Chats/${name}.abchat`
  await app.vault.create(
    path,
    serializeChat({
      metadata: { type: 'abele-chat', created: '2026-01-01', title: name },
      messages: [{ id: 'm1', role: 'user', content: 'hi', timestamp: 1 }],
      internalMessages: [],
    })
  )
  ChatStorage.getInstance().addHistoryEntry({ path, title: name, created: '2026-01-01' })
  const session = new ChatSession(ChatService.getInstance())
  await session.load(app.vault.getAbstractFileByPath(path) as TFile)
  ChatService.getInstance().adoptSession(session)
  session.toolModes.value = modes
  return session
}

const run = (session: ChatSession | undefined, input: Record<string, unknown>) =>
  createBackgroundTaskTool().execute('call', input, undefined, {
    session,
    app,
    interactive: true,
    approved: true,
    listenerRevision: 'approved',
  } as unknown as ToolContext)
const said = (result: Awaited<ReturnType<typeof run>>) =>
  JSON.parse((result.content[0] as { text: string }).text) as unknown

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  app = useVault([{ path: SCRIPT, content: '// @name Sample inbox' }])
  Object.assign(app.workspace ?? ((app as unknown as { workspace: object }).workspace = {}), {
    containerEl: document.body,
    getActiveFile: () => null,
    getLastOpenFiles: () => [],
  })
  AgentRegistry.destroy()
  ChatStorage.destroy()
  ChatService.getInstance().destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    enabled: true,
    providers: [provider],
    agents: [],
    defaultAgentId: '',
    chatHistory: [],
    chatFolder: 'AI/Chats/{{name}}',
    scriptsFolder: 'Scripts',
  }
  AbeleConfig.getInstance().saveSettings = vi.fn(async () => {})
  const agents = AgentRegistry.getInstance()
  agents.setDefault(agents.create({ name: 'Sample', providerId: 'p1', modelId: 'big' }).id)
  vi.spyOn(ChatService.getInstance(), 'saveTabs').mockImplementation(() => {})
  execute.mockReset()
  const script = {
    path: SCRIPT,
    hash: 'approved',
    source: 'sample',
    meta: { name: 'Sample inbox', params: [] },
  }
  vi.spyOn(ScriptService, 'getInstance').mockReturnValue({
    get: (path: string) => (path === SCRIPT ? script : undefined),
    getAll: () => [script],
    getEnabledToolScripts: () => [script],
    refreshForReview: async () => {},
    execute,
  } as unknown as ScriptService)
  start()
})

afterEach(() => {
  stop()
  ChatService.getInstance().destroy()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each([false, true])(
  'starts the approved listener from its offered tool name (automatic=%s)',
  async (automatic) => {
    AbeleConfig.getInstance().ai.scriptsEnabled = true
    const session = await openChat('Named listener', { [TOOL]: 'auto' })
    expect(session.scopeResolver.isInScope(SCRIPT)).toBe(false)
    session.inheritToolSections(['scripts'])
    const internals = session as unknown as { summarizer: Record<string, () => Promise<void>> }
    for (const name of ['generateTitle', 'generateSummary', 'generateRecap', 'autoCompactIfNeeded'])
      vi.spyOn(internals.summarizer, name).mockResolvedValue(undefined)
    execute.mockResolvedValue(JSON.stringify({ cursor: 'first', items: [], more: false }))
    const name = 'manage_background_tasks'
    let turn = 0
    vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async (opts) => {
      const messages = [...opts.messages]
      if (turn++) {
        messages.push({
          role: 'assistant',
          content: [{ type: 'text', text: 'Started' }],
          stopReason: 'stop',
          timestamp: 2,
        } as Message)
        return { messages }
      }
      const script = opts.tools.find((tool) => tool.name === TOOL)
      expect(script).toBeDefined()
      expect(opts.tools.find((tool) => tool.name === name)?.description).toContain('script_<slug>')
      const call: ToolCallContent = {
        type: 'toolCall',
        id: 'named-listener',
        name,
        arguments: { action: 'start_listener', script: script?.name },
      }
      expect(await opts.beforeToolCall?.(name, call.id, call.arguments)).toEqual({ pause: true })
      return { messages, pausedAt: [call] }
    })
    if (automatic) {
      const wake = vi.spyOn(session, 'sendMessage')
      expect(session.wakeDelegationResult('sample-result')).toBe(true)
      await wake.mock.results[0].value
    } else await session.sendMessage('Start the listener')
    expect(session.isAutomaticTurn).toBe(automatic)
    expect(session.listenerReview.value).toMatchObject({
      call: 'named-listener',
      path: SCRIPT,
      revision: 'approved',
    })
    expect(execute).not.toHaveBeenCalled()
    await session.approveToolCall()
    await vi.waitFor(() =>
      expect(execute).toHaveBeenCalledWith(SCRIPT, expect.anything(), expect.anything())
    )
    const [task] = await vaultBackgroundCommands().commands(session.delegationParentId)
    expect(task.listener).toMatchObject({ script: SCRIPT, revision: 'approved' })
    if (automatic) {
      await expect(run(session, { action: 'stop', task_id: task.id })).rejects.toThrow(
        'no such task in this chat'
      )
      expect(hasRunningListener(session.delegationParentId)).toBe(true)
    }
    expect(session.scopeResolver.isInScope(SCRIPT)).toBe(false)
    await session.saveForRelease()
  }
)

it('answers for a chat that never had a task, without showing the tasks of another', async () => {
  const busy = await openChat('Busy', { create_script: 'ask' })
  const id = await vaultBackgroundCommands().registerListener(
    'sample',
    await busy.ensureDelegationParentId(),
    { path: 'AI/Chats/Busy.abchat', node: '', nodeIdentity: '', stream: '', scriptTool: TOOL },
    { script: SCRIPT, revision: 'approved', params: {}, device: 'sample' }
  )
  expect(said(await run(busy, { action: 'list' }))).toHaveLength(1)

  const fresh = await openChat('Fresh', { create_script: 'ask' })
  expect(fresh.delegationParentId).toBeUndefined()
  expect(said(await run(fresh, { action: 'list' }))).toEqual([])
  for (const action of ['read', 'watch', 'stop'])
    await expect(run(fresh, { action, task_id: id })).rejects.toThrow(/no such task in this chat/i)
  expect((await vaultBackgroundCommands().commands())[0].command?.stopRequested).toBeFalsy()
  await expect(run(undefined, { action: 'list' })).rejects.toThrow('owning chat')
  await busy.saveForRelease()
})

it('starts an approved script that was never switched, resumes it after a reload and stops it when switched off', async () => {
  let sent = 0
  execute.mockImplementation(async (_path: string, _params: unknown, opts: ExecuteOptions) => {
    if (opts.background!.listener!.op === 'ack') return 'true'
    sent++
    return JSON.stringify({
      cursor: String(sent),
      items: [{ id: `i${sent}`, data: 'x' }],
      more: false,
    })
  })
  const wake = vi.spyOn(ChatSession.prototype, 'wakeForBackgroundTasks').mockResolvedValue(true)
  const session = await openChat('Inbox', { fetch: 'auto', create_script: 'off' })
  expect(session.toolModes.value[TOOL]).toBeUndefined()
  await run(session, { action: 'start_listener', script: SCRIPT })
  const chat = session.delegationParentId!
  expect(hasRunningListener(chat)).toBe(true)
  await vi.waitFor(() => expect(wake).toHaveBeenCalled(), { timeout: 5000 })

  stop()
  expect(hasRunningListener(chat)).toBe(false)
  const before = sent
  wake.mockClear()
  start()
  await vi.waitFor(() => expect(sent).toBeGreaterThan(before), { timeout: 5000 })
  await vi.waitFor(() => expect(wake).toHaveBeenCalled(), { timeout: 5000 })
  expect(hasRunningListener(chat)).toBe(true)

  const current = ChatService.getInstance()
    .getAllSessions()
    .find((s) => s.delegationParentId === chat)!
  current.toolModes.value = { ...current.toolModes.value, [TOOL]: 'off' }
  await vi.waitFor(() => expect(hasRunningListener(chat)).toBe(false), { timeout: 5000 })
  await current.saveForRelease()
  const last = sent
  stop()
  start()
  // The restart looks at the switch again and gives up on its own.
  await vi.waitFor(
    async () =>
      expect((await vaultBackgroundCommands().commands())[0].listener?.autoStart).toBe(false),
    { timeout: 5000 }
  )
  expect(hasRunningListener(chat)).toBe(false)
  expect(sent).toBe(last)
}, 20000)

it.each(['first', 'behind another call'])(
  'refuses a switched-off script without a card when the call is %s',
  async (place) => {
    const session = await openChat('Refused', { create_script: 'ask', [TOOL]: 'off' })
    const internals = session as unknown as { summarizer: Record<string, () => Promise<void>> }
    for (const name of ['generateTitle', 'generateSummary', 'generateRecap', 'autoCompactIfNeeded'])
      vi.spyOn(internals.summarizer, name).mockResolvedValue(undefined)
    const call: ToolCallContent = {
      type: 'toolCall',
      id: 'sample',
      name: 'manage_background_tasks',
      arguments: { action: 'start_listener', script: TOOL },
    }
    let reason: string | undefined
    let turn = 0
    vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async (opts) => {
      const messages = [...opts.messages]
      if (!turn++) {
        // The loop hands over the rest of a paused turn without asking about each call.
        if (place !== 'first') return { messages, pausedAt: [call] }
        const verdict = await opts.beforeToolCall?.(call.name, call.id, call.arguments)
        if (verdict?.pause) return { messages, pausedAt: [call] }
        reason = verdict?.reason
      } else {
        reason = messages
          .flatMap((m) => (m.role === 'toolResult' ? m.content : []))
          .map((part) => (part as { text?: string }).text)
          .join('')
      }
      return {
        messages: [
          ...messages,
          {
            role: 'assistant',
            content: [{ type: 'text', text: 'done' }],
            stopReason: 'stop',
            timestamp: 2,
          } as unknown as Message,
        ],
      }
    })
    await session.sendMessage('Start it')
    expect(session.pendingToolCalls.value).toEqual([])
    expect(session.listenerReview.value).toBeFalsy()
    for (const word of ['Sample inbox', TOOL, 'Tools', 'Scripts']) expect(reason).toContain(word)
    expect(reason).not.toContain(SCRIPT)
    // The same words when it was switched off while the card was already open.
    await expect(run(session, { action: 'start_listener', script: SCRIPT })).rejects.toThrow(reason)
    expect(execute).not.toHaveBeenCalled()
    await session.saveForRelease()
  }
)

it('starts and changes the wake policy of a background script in an automatic turn', async () => {
  const session = await openChat('Sample script', { [TOOL]: 'auto' })
  const script = ScriptService.getInstance().get(SCRIPT)!
  script.hash = await sha256('// @name Sample inbox')
  session.automaticTurn = true
  execute.mockResolvedValue('sample output')
  const result = await createScriptTools()[0].execute(
    'sample-script',
    { _background: { wake: 'completion' } },
    undefined,
    { session, app } as unknown as ToolContext
  )
  const { task_id } = said(result) as { task_id: string }
  await run(session, { action: 'watch', task_id, background: { wake: 'output' } })
  expect(
    (await vaultBackgroundCommands().commands(session.delegationParentId))[0].policy.wake
  ).toBe('output')
})

it('keeps Stop in force while an automatic turn loads model history', async () => {
  const session = await openChat('Sample stop', {})
  session.automaticTurn = true
  const chat = await session.ensureDelegationParentId()
  const registry = vaultBackgroundCommands()
  await registry.registerHttp(
    'sample-pending',
    chat,
    { wake: 'completion' },
    {
      node: '',
      nodeIdentity: '',
      stream: '',
      path: session.currentChatFile.value!.path,
      scriptTool: TOOL,
    }
  )
  let loaded!: () => void
  vi.spyOn(session, 'ensureModelHistory').mockReturnValue(
    new Promise<void>((resolve) => {
      loaded = resolve
    })
  )
  const loop = vi.spyOn(session, 'runAgentLoopOnce').mockResolvedValue(undefined)
  const turn = session.runAgentLoop(true)
  session.abort()
  loaded()
  await turn
  expect(loop).not.toHaveBeenCalled()
  expect(session.wakeDelegationResult('sample-late-result')).toBe(false)
  await vi.waitFor(async () => expect((await registry.commands(chat))[0].wakePaused).toBe(true))
})

it('continues a chain of three background runs through approvals and wakes once per completion', async () => {
  stop()
  stop = startVaultBackgroundCommands(app as never, () => false)
  AbeleConfig.getInstance().ai.scriptsEnabled = true
  const session = await openChat('Sample chain', { [TOOL]: 'ask' })
  session.inheritToolSections(['scripts'])
  const script = ScriptService.getInstance().get(SCRIPT)!
  script.hash = await sha256('// @name Sample inbox')
  execute.mockResolvedValue('sample result')
  const summarizer = session as unknown as { summarizer: Record<string, () => Promise<void>> }
  for (const name of ['generateTitle', 'generateSummary', 'generateRecap', 'autoCompactIfNeeded'])
    vi.spyOn(summarizer.summarizer, name).mockResolvedValue(undefined)

  const args = { _background: { wake: 'completion' } }
  const registry = vaultBackgroundCommands()
  const chat = await session.ensureDelegationParentId()
  let launch = 1
  let answered = true
  vi.spyOn(AgentLoop.prototype, 'run').mockImplementation(async (opts) => {
    await opts.onFirstAssistantTurn?.()
    const messages = [...opts.messages]
    if (answered && launch < 3) {
      expect(session.isAutomaticTurn).toBe(true)
      const call: ToolCallContent = {
        type: 'toolCall',
        name: TOOL,
        id: 'sample-stage-' + ++launch,
        arguments: args,
      }
      answered = false
      expect(await opts.beforeToolCall?.(TOOL, call.id, args)).toEqual({ pause: true })
      return { messages, pausedAt: [call] }
    }
    answered = true
    return {
      messages: [
        ...messages,
        {
          role: 'assistant',
          content: [{ type: 'text', text: 'Done' }],
          stopReason: 'stop',
          timestamp: 2,
        } as Message,
      ],
    }
  })
  await createScriptTools()[0].execute('sample-stage-1', args, undefined, {
    session,
    app,
    approved: true,
  } as unknown as ToolContext)
  for (const stage of [1, 2, 3]) {
    await vi.waitFor(async () => {
      const tasks = await registry.commands(chat)
      expect(tasks).toHaveLength(stage)
      expect(tasks.every((task) => task.terminal?.kind === 'exit')).toBe(true)
    })
    expect(
      await registry.deliver(chat, {
        admit: (owner, batch) => session.wakeForBackgroundTasks(owner, batch, () => true),
      })
    ).toBe(true)
    if (stage < 3) {
      expect(session.pendingToolCalls.value[0]?.id).toBe('sample-stage-' + (stage + 1))
      await session.approveToolCall()
    }
  }
  expect(execute).toHaveBeenCalledTimes(3)
  expect(await registry.claim(chat)).toBeUndefined()
})
