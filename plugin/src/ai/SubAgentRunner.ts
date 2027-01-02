import { countDelegateBranch } from '@/diagnostics/healthActivity'
import { ANSWER_FORM_TOOL, answerFormMode } from './scriptAnswers'
import { newFormOwner, waitingForms } from '@/scripting/WaitingForms'
import { AgentLoop } from './client/AgentLoop'
import { needsSecretApproval } from './tools/secretUtils'
import type { AgentTool, ModelConfig, Message, TextContent } from './client'
import { ScopeResolver } from './ScopeResolver'
import { trackOpenScope } from './scopeEntries'
import type { AgentDefinition } from './agents/types'
import type { ToolContext } from './toolContext'
import type { App } from 'obsidian'
import { WRITE_TOOLS, DECK_WRITE_TOOLS } from './types'
import { skillNeedsApproval } from './tools/SkillTool'
import { ReadGuard, withReadGuard } from './readGuard'
import { ResultStore, withResultStore } from './resultStore'
import { GlobalStore } from '@/stores/GlobalStore'
import { AgentRegistry } from './agents/AgentRegistry'
import { toolPermissionKey } from './mcp/permissions'
import { AbeleConfig } from '@/services/AbeleConfig'

export interface SubAgentTask {
  systemPrompt: string
  userMessage: string
  images?: Array<{ dataUrl: string }>
  tools: AgentTool[]
  model: ModelConfig
  signal?: AbortSignal
  /** Invocation-owned IO only; scope and permissions still come from the target agent. */
  app?: App
}

/** Same source-path checks as an ordinary chat; destination restrictions are separate policy. */
const SCOPED = [
  'read',
  'edit',
  'replace',
  'write',
  'rm',
  'mv',
  'cp',
  'read_image',
  'look_at_drawing',
  'deck_read',
  'deck_edit',
  'deck_check',
  'present',
  'canvas_read',
  'canvas_edit',
  'canvas_layout',
  'canvas_steps',
  'canvas_export',
  'look_at_canvas',
  'ls',
  'find',
]
const READ = [
  'read',
  'read_result',
  'ls',
  'find',
  'workspace',
  'skill',
  'query_docs',
  'list_templates',
  'read_image',
  'look_at_drawing',
  'questions',
]

export function runScopeFor(agent: AgentDefinition): ScopeResolver {
  const scope = new ScopeResolver()
  scope.entries.value = [...agent.scope]
  scope.setFullVaultAccess(agent.fullVaultAccess)
  return scope
}

/** An unattended agent refuses anything an ordinary chat would have to ask about. */
export function subAgentRefusal(
  toolName: string,
  args: Record<string, unknown>,
  agent: AgentDefinition,
  scope: ScopeResolver,
  permissionKey = toolPermissionKey(toolName, AbeleConfig.getInstance().ai.mcpServers)
): string | null {
  if (needsSecretApproval(toolName, args)) return 'Saved-key requests require interactive approval'
  if (toolName === 'delegate') return 'Script-started agents cannot delegate'
  if (SCOPED.includes(toolName)) {
    const path = (args.path || args.from) as string
    if (path && !(toolName === 'ls' ? scope.isFolderInScope(path) : scope.isInScope(path)))
      return `Access denied: ${path} is not in workspace scope`
  }
  if (toolName === 'skill' && skillNeedsApproval(args.name, agent, scope))
    return 'This skill needs interactive approval'
  if (READ.includes(toolName)) return null
  if (DECK_WRITE_TOOLS.includes(toolName) && agent.toolModes[toolName] !== 'auto')
    return `${toolName} needs its own On mode; an unattended agent cannot ask for approval`
  if (WRITE_TOOLS.includes(toolName)) {
    return agent.permissionMode === 'allow-edit' || agent.permissionMode === 'allow-all'
      ? null
      : `Write operations need approval (permission mode: ${agent.permissionMode})`
  }
  if (['rm', 'mv', 'cp'].includes(toolName)) {
    return agent.permissionMode === 'allow-all'
      ? null
      : `${toolName} needs approval (permission mode: ${agent.permissionMode})`
  }
  const mode =
    toolName === ANSWER_FORM_TOOL
      ? answerFormMode(agent.toolModes)
      : (agent.toolModes[permissionKey] ?? 'off')
  return mode === 'auto'
    ? null
    : mode === 'off'
      ? `${toolName} is not enabled`
      : `${toolName} needs approval, which an unattended agent cannot ask for`
}

/** Run with the target's own access. The run takes ownership of its scope. */
export async function runSubAgent(
  task: SubAgentTask,
  agent: AgentDefinition,
  scope = runScopeFor(agent)
): Promise<string> {
  try {
    return await executeSubAgent(task, agent, scope)
  } finally {
    scope.destroy()
  }
}

async function executeSubAgent(
  task: SubAgentTask,
  agent: AgentDefinition,
  scope: ScopeResolver
): Promise<string> {
  if (task.signal?.aborted) throw new Error('Aborted')
  const host = GlobalStore.getInstance().app
  const app = task.app ?? host
  const agentId = agent.id
  const owner = newFormOwner()
  const ctx: ToolContext = {
    scope,
    agentId,
    formOwner: owner,
    interactive: false,
    app,
    validateWrite: () => {
      if (
        GlobalStore.getInstance().app !== host ||
        agent.id !== agentId ||
        AgentRegistry.getInstance().get(agentId) !== agent
      )
        throw new Error('ZIP invocation owner changed')
      const refused = subAgentRefusal('zip', {}, agent, scope)
      if (refused) throw new Error(refused)
    },
  }
  const bound = task.tools.map((tool) => ({
    ...tool,
    execute: (
      id: string,
      params: Record<string, unknown>,
      signal?: AbortSignal,
      call?: ToolContext
    ) => tool.execute(id, params, signal, { ...ctx, seenHash: call?.seenHash }),
  }))
  const guard = new ReadGuard({ history: () => [], scope: () => scope })
  const images = task.images ?? []
  if (
    images.length > 32 ||
    images.some(
      (image) => !/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/]+=*$/.test(image.dataUrl)
    )
  )
    throw new Error('Agent images must be at most 32 JPEG, WebP or PNG data URLs')
  const messages: Message[] = [
    {
      role: 'user',
      content: images.length
        ? [
            { type: 'text', text: task.userMessage },
            ...images.map((image) => ({
              type: 'image_url' as const,
              image_url: { url: image.dataUrl },
            })),
          ]
        : task.userMessage,
      timestamp: Date.now(),
    },
  ]
  const loop = new AgentLoop()
  const untrackScope = trackOpenScope(scope)
  let imageFailure = ''
  const unsubscribe = images.length
    ? loop.subscribe((event) => {
        if (event.type === 'stream_event' && event.event.type === 'error')
          imageFailure = event.event.error
      })
    : () => {}
  const tools = withResultStore(
    withReadGuard(bound, guard),
    new ResultStore({ messages: () => [] })
  )
  countDelegateBranch(1)
  const result = await loop
    .run({
      model: task.model,
      systemPrompt: task.systemPrompt,
      tools,
      messages,
      streamOptions: { signal: task.signal },
      beforeToolCall: async (name, _id, args) => {
        if (task.signal?.aborted) return { block: true, reason: 'Aborted' }
        const reason = subAgentRefusal(
          name,
          args,
          agent,
          scope,
          task.tools.find((t) => t.name === name)?.permissionKey
        )
        if (reason) return { block: true, reason }
      },
    })
    .finally(() => {
      countDelegateBranch(-1)
      unsubscribe()
      untrackScope()
      waitingForms.abandon(owner, task.signal?.aborted ? 'chat-stopped' : 'chat-closed')
    })
  const last = [...result.messages].reverse().find((message) => message.role === 'assistant')
  if (imageFailure)
    throw new Error(
      `Image input failed for model "${task.model.name}"; select a model that supports images. ${imageFailure}`
    )
  return last
    ? last.content
        .filter((part): part is TextContent => part.type === 'text')
        .map((part) => part.text)
        .join('\n')
    : ''
}
