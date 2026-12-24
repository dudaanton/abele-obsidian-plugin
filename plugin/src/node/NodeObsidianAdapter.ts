import { TFile } from 'obsidian'
import { obsidianDeviceName } from './obsidianDevice'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { resolveTargetAgent } from '@/ai/DelegateRun'
import { ObsidianDelegateArgumentsSchema, QuestionnaireQuestionsSchema } from '@abele/node-protocol'
import { ScopeResolver } from '@/ai/ScopeResolver'
import { ordinaryNeedsApproval, ORDINARY_SCOPED_TOOLS } from '@/ai/ordinaryToolPolicy'
import {
  downloadKeyRecipient,
  DownloadKeyBindingChanged,
  needsSecretApproval,
  type DownloadKeyRecipient,
} from '@/ai/tools/secretUtils'
import { createAgentTools, getToolRegistry } from '@/ai/tools'
import { createRenameChatTool, validateChatTitle } from '@/ai/tools/RenameChatTool'
import { skillNeedsApproval } from '@/ai/tools/SkillTool'
import { CORE_TOOLS, NODE_ACTION_TOOLS, type PermissionMode } from '@/ai/types'
import { contentHash, ReadGuard } from '@/ai/readGuard'
import type { AgentTool, AgentToolResult, Message, ReadMark } from '@/ai/client'
import { ResultStore, createReadResultTool } from '@/ai/resultStore'
import { GlobalStore } from '@/stores/GlobalStore'
import type { ToolContext } from '@/ai/toolContext'
import { toolPermissionKey } from '@/ai/mcp/permissions'
import { AbeleConfig } from '@/services/AbeleConfig'
import { ANSWER_FORM_TOOL } from '@/ai/scriptAnswers'
import { nodeFormOwner } from '@/scripting/WaitingForms'
import {
  ObsidianNotExecuted,
  type ObsidianInvocation,
  type ObsidianToolAdapter,
} from './NodeObsidianExecutor'

export interface ObsidianToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  mode: 'off' | 'ask' | 'auto'
}

/** Preserve ordinary names where the node accepts them; bind other aliases to exact handlers. */
export const wireName = (name: string): string =>
  /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : `abeleTool_${contentHash(name)}`

/** Ordinary registry, handlers and guards bound to one node agent, never the active vault chat. */
export class NodeObsidianAdapter implements ObsidianToolAdapter {
  private readonly scope = new ScopeResolver()
  private readonly guardScope = new ScopeResolver()
  private readonly guard = new ReadGuard({ history: () => [], scope: () => this.guardScope })
  private history: Message[] = []
  private readonly results = new ResultStore({ messages: () => this.history })
  constructor(
    readonly agentId: string,
    readonly revision: string,
    private readonly marks: (session: string, run: string) => Promise<ReadMark[]>,
    private readonly previousResults: (
      session: string
    ) => Promise<AgentToolResult[]> = async () => [],
    private readonly effectivePermissionMode?: () => PermissionMode | undefined,
    private readonly readOwnerMode?: () => Promise<PermissionMode>,
    private readonly sessionTitle?: {
      read: () => Promise<string>
      rename: (title: string) => Promise<unknown>
    }
  ) {
    this.guardScope.setFullVaultAccess(true)
  }

  async refreshPermissionMode(): Promise<PermissionMode | undefined> {
    return this.readOwnerMode ? this.readOwnerMode() : this.effectivePermissionMode?.()
  }

  private agent(sessionMode = true, permissionMode?: PermissionMode) {
    const agent = AgentRegistry.getInstance().get(this.agentId)
    if (!agent) throw new ObsidianNotExecuted('This agent is no longer configured')
    this.scope.entries.value = agent.scope.map((entry) => ({ ...entry }))
    this.scope.setFullVaultAccess(agent.fullVaultAccess)
    this.scope.invalidate()
    const mode = sessionMode ? (permissionMode ?? this.effectivePermissionMode?.()) : undefined
    return mode ? { ...agent, permissionMode: mode } : agent
  }
  private registry(permissionMode?: PermissionMode): AgentTool[] {
    const sessionTitle = this.sessionTitle
    return [
      ...createAgentTools({
        agentId: this.agentId,
        scope: this.scope,
        githubAgent: () => this.agent(true, permissionMode),
      }),
      ...(sessionTitle
        ? [
            createRenameChatTool(undefined, async (title, signal) => {
              signal?.throwIfAborted()
              await sessionTitle.rename(title)
            }),
          ]
        : []),
      createReadResultTool(this.results),
    ]
  }
  private asks(
    name: string,
    args?: Record<string, unknown>,
    permissionKey?: string,
    sessionMode = true,
    permissionMode?: PermissionMode
  ): boolean {
    const agent = this.agent(sessionMode, permissionMode)
    return ordinaryNeedsApproval(
      {
        permissionMode:
          agent.node && agent.toolModes[permissionKey ?? name] === 'auto'
            ? 'allow-all'
            : agent.permissionMode,
        toolModes: agent.toolModes,
        getToolMode: (tool) =>
          agent.toolModes[toolPermissionKey(tool, AbeleConfig.getInstance().ai.mcpServers)] ??
          'off',
        outOfScopePath: (tool, params) => {
          if (!ORDINARY_SCOPED_TOOLS.includes(tool)) return null
          const path = params?.path ?? params?.from
          return typeof path === 'string' && !this.scope.isInScope(path) ? path : null
        },
        bookAnchored: false,
        skillNeedsApproval: (skill) => skillNeedsApproval(skill, agent, this.scope),
      },
      name,
      args,
      permissionKey
    )
  }
  tools(): ObsidianToolDefinition[] {
    const agent = this.agent(false)
    const all = this.registry()
    const allowed = new Set(
      AgentRegistry.getInstance()
        .filterTools(agent, all)
        .map((tool) => tool.name)
    )
    return all.map((tool) => ({
      name: wireName(tool.name),
      description: tool.description,
      inputSchema: tool.parameters,
      mode: !allowed.has(tool.name)
        ? 'off'
        : tool.name === ANSWER_FORM_TOOL
          ? 'auto'
          : agent.node && agent.toolModes[tool.permissionKey ?? tool.name] !== undefined
            ? agent.permissionMode === 'allow-all' &&
              [...NODE_ACTION_TOOLS, 'node_git_commit', 'node_worktree_remove'].includes(
                tool.name
              ) &&
              agent.toolModes[tool.permissionKey ?? tool.name] !== 'off'
              ? 'auto'
              : agent.toolModes[tool.permissionKey ?? tool.name]
            : this.asks(tool.name, undefined, tool.permissionKey, false)
              ? 'ask'
              : 'auto',
    }))
  }
  toolRegistry() {
    const tools = this.registry()
    const names = new Set(tools.map((tool) => tool.name))
    return getToolRegistry(tools).filter((tool) => names.has(tool.name))
  }
  permissionModes(ceiling: ReadonlyMap<string, 'off' | 'ask' | 'auto'>) {
    const current = new Map(this.tools().map((tool) => [tool.name, tool.mode]))
    const rank = { off: 0, ask: 1, auto: 2 }
    return Object.fromEntries(
      this.registry().map((tool) => {
        const name = wireName(tool.name),
          a = current.get(name) ?? 'off',
          b = ceiling.get(name) ?? 'off'
        return [tool.permissionKey ?? tool.name, rank[a] <= rank[b] ? a : b]
      })
    )
  }
  private tool(i: ObsidianInvocation, permissionMode?: PermissionMode): AgentTool {
    const agent = this.agent(true, permissionMode)
    const matches = AgentRegistry.getInstance()
      .filterTools(agent, this.registry(permissionMode))
      .filter((tool) => wireName(tool.name) === i.tool_name)
    if (matches.length > 1) throw new ObsidianNotExecuted('This tool alias is ambiguous')
    const tool = matches[0]
    // `filterTools` left it in because a script it answers is allowed; it has no mode of its own.
    if (tool?.name === ANSWER_FORM_TOOL) return tool
    if (
      !tool ||
      (agent.node && agent.toolModes[tool.permissionKey ?? tool.name] === 'off') ||
      (!CORE_TOOLS.has(tool.name) &&
        (agent.toolModes[tool.permissionKey ?? tool.name] ?? 'off') === 'off')
    )
      throw new ObsidianNotExecuted('This tool is disabled for the agent')
    return tool
  }
  async prepare(i: ObsidianInvocation) {
    return this.prepareWithMode(i, await this.refreshPermissionMode())
  }

  private async prepareWithMode(i: ObsidianInvocation, permissionMode?: PermissionMode) {
    const tool = this.tool(i, permissionMode)
    if (
      tool.name === 'questions' &&
      !QuestionnaireQuestionsSchema.safeParse(i.arguments.questions).success
    )
      throw new ObsidianNotExecuted(
        'The questionnaire is invalid or exceeds the node transport bounds'
      )
    if (tool.name === 'delegate') {
      const args = ObsidianDelegateArgumentsSchema.safeParse(i.arguments)
      if (!args.success) throw new ObsidianNotExecuted('Invalid delegation arguments')
      const target = resolveTargetAgent(args.data.agent)
      if (!target || target.node)
        throw new ObsidianNotExecuted(`Agent "${args.data.agent}" not found`)
      if ((this.agent(true, permissionMode).maxDelegateDepth ?? 0) <= 0)
        throw new ObsidianNotExecuted('This agent cannot delegate at its current depth limit')
    }
    this.history = (await this.previousResults(i.session_id)).map((result, index) => ({
      role: 'toolResult',
      toolCallId: String(index),
      toolName: 'stored',
      content: result.content,
      stored: result.stored,
      isError: false,
      timestamp: 0,
    }))
    const args = i.arguments
    const path =
      typeof args.path === 'string'
        ? args.path
        : typeof args.from === 'string'
          ? args.from
          : undefined
    const preview: Record<string, unknown> & { downloadKeyRecipient?: DownloadKeyRecipient } = {
      tool_name: tool.name,
      device: obsidianDeviceName(),
    }
    try {
      const keyRecipient = downloadKeyRecipient(tool.name, args)
      if (keyRecipient) preview.downloadKeyRecipient = keyRecipient
    } catch (error) {
      throw new ObsidianNotExecuted(String(error))
    }
    if (tool.name === 'rename_chat' && this.sessionTitle) {
      const old = await this.sessionTitle.read()
      const title = validateChatTitle(args.title)
      if (old === title) throw new ObsidianNotExecuted('This chat already has that title')
      preview.diff = { old, new: title }
    }
    if (path) {
      preview.path = path
      const app = GlobalStore.getInstance().app
      const file = app.vault.getAbstractFileByPath(path)
      const old = file instanceof TFile ? await app.vault.read(file) : null
      // Source evidence is part of the exact approval, even for calls without a text diff.
      preview.sourceHash = old === null ? null : contentHash(old)
      if (tool.name === 'create') {
        preview.content = args.content
      } else if (tool.name === 'write') {
        preview.diff = { old: old ?? '', new: args.content }
      } else if (
        tool.name === 'edit' &&
        old !== null &&
        typeof args.old_string === 'string' &&
        typeof args.new_string === 'string'
      ) {
        preview.diff = { old, new: old.replace(args.old_string, () => args.new_string as string) }
      }
    }
    if (JSON.stringify(preview).length > 65536)
      throw new ObsidianNotExecuted(
        'The tool preview exceeds the node size limit. Read or edit a smaller passage.'
      )
    return {
      preview,
      needsApproval: this.asks(tool.name, args, tool.permissionKey, true, permissionMode),
    }
  }
  async execute(
    i: ObsidianInvocation,
    bypass: boolean,
    signal: AbortSignal
  ): Promise<Record<string, unknown>> {
    // Keep one operation's permission read across every asynchronous preparation
    // and execution step. A concurrent read must not invalidate or replace it.
    const permissionMode = await this.refreshPermissionMode()
    const tool = this.tool(i, permissionMode)
    const prepared = await this.prepareWithMode(i, permissionMode)
    if (i.preview && JSON.stringify(prepared.preview) !== JSON.stringify(i.preview))
      throw new ObsidianNotExecuted(
        'The target changed after approval. Request the action again from the current source.'
      )
    // A ready envelope and the first claim authorize exactly this prepared call. Bypass is
    // supplied by the node, never an argument controlled by the provider.
    if (!bypass && prepared.needsApproval && !i.preview)
      throw new ObsidianNotExecuted('This action needs an exact approval before execution')
    const recipient = prepared.preview.downloadKeyRecipient
    if (recipient && needsSecretApproval(tool.name, i.arguments))
      throw new ObsidianNotExecuted(
        'Allow the saved key address on the device running this download.'
      )
    this.guard.settle()
    this.guard.note(await this.marks(i.session_id, i.run_id))
    const judged: Pick<ToolContext, 'seenHash'> = {}
    const refused = await this.guard.check(tool.name, i.arguments, judged)
    if (refused) throw new ObsidianNotExecuted(refused)
    const scope = this.scope.snapshot()
    // The per-action approval widens only this invocation's ordinary handler context.
    const path = i.arguments.path ?? i.arguments.from
    if (typeof path === 'string' && (bypass || i.preview)) scope.addFile(path)
    try {
      signal.throwIfAborted()
      const result = await tool.execute(i.invocation_id, i.arguments, signal, {
        ...judged,
        scope,
        agentId: this.agentId,
        formOwner: nodeFormOwner(i.session_id),
        interactive: true,
        approved: true,
        downloadKeyConsent: recipient && { ...recipient, requireRemembered: true },
        validateWrite: () => {
          signal.throwIfAborted()
          this.tool(i, permissionMode)
        },
      })
      await this.guard.record(tool.name, i.arguments, result)
      this.results.keep(tool.name, i.invocation_id, result)
      return { ...result }
    } catch (error) {
      if (error instanceof DownloadKeyBindingChanged) throw new ObsidianNotExecuted(error.message)
      throw error
    } finally {
      scope.destroy()
    }
  }
  destroy(): void {
    this.scope.destroy()
    this.guardScope.destroy()
  }
}
