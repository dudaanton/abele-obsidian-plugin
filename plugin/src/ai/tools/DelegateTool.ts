import type { AgentTool } from '../client'
import type { ChatSession } from '../ChatSession'
import { AgentRegistry } from '../agents/AgentRegistry'
import {
  DelegateRun,
  canDelegate,
  resolveTargetAgent,
  MAX_DELEGATE_ITEMS,
  MAX_RUNS_PER_CHAT,
} from '../DelegateRun'
import type { RunBranch } from '../RunStorage'
import { describedLazily } from './lazyDescription'

const DEFAULT_BATCH_SIZE = 5
const MAX_BATCH_SIZE = 10

/**
 * Lists the agents that can be delegated to, the way `SkillTool` lists skills.
 *
 * Utility agents are included on purpose: hidden from the chat picker is the point of them —
 * they exist to be called by something else.
 */
function buildDescription(): string {
  const agents = AgentRegistry.getInstance().list({ includeUtility: true })
  const lines = agents
    .map((a) => `- ${a.name}${a.description ? ': ' + a.description : ''}`)
    .join('\n')

  return [
    'Hand a task to another agent. Its instructions are its own, but its tools, scope and',
    'permissions never exceed this chat and are the stricter of both. Its conversation is kept',
    'and can be opened, so you do not need to summarise it back.',
    '',
    'Pass `items` to fan out: each item gets its own sub-agent and its own fresh context.',
    '',
    agents.length ? `Available agents:\n${lines}` : 'No agents are configured.',
  ].join('\n')
}

export function createDelegateTool(owner?: ChatSession): AgentTool {
  const tool: Omit<AgentTool, 'description'> = {
    name: 'delegate',
    label: 'Delegate to agent',
    parameters: {
      type: 'object',
      properties: {
        agent: {
          type: 'string',
          description: 'Name of the agent to hand the task to.',
        },
        task: {
          type: 'string',
          description:
            'What to do. Be specific — a sub-agent sees only this, and one item if you fan out.',
        },
        items: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional. One sub-agent per item, each processing the task against its own item.',
        },
        batch_size: {
          type: 'number',
          description: `Sub-agents to run at once when fanning out (default ${DEFAULT_BATCH_SIZE}, max ${MAX_BATCH_SIZE}).`,
        },
      },
      required: ['agent', 'task'],
    },
    execute: async (toolCallId, params, signal, ctx) => {
      const agentName = params.agent as string
      const task = params.task as string
      const items = (params.items as string[]) ?? []
      const batchSize = Math.min(
        Math.max(Math.floor(Number(params.batch_size) || DEFAULT_BATCH_SIZE), 1),
        MAX_BATCH_SIZE
      )

      if (!agentName) throw new Error('Missing required parameter: agent')
      if (!task) throw new Error('Missing required parameter: task')
      if (ctx?.delegate) return ctx.delegate(toolCallId, params, signal)

      const parent = ctx?.session ?? owner
      if (!parent) throw new Error('No active chat to delegate from')

      if (!canDelegate(parent)) {
        const agent = parent.agent.value
        throw new Error(
          agent
            ? `"${agent.name}" may delegate ${agent.maxDelegateDepth} level(s) deep and is already ${parent.depth} deep`
            : 'This chat has no agent and cannot delegate'
        )
      }

      if (!Array.isArray(items) || items.some((item) => typeof item !== 'string'))
        throw new Error('items must be a list of strings')
      if (items.length > MAX_DELEGATE_ITEMS)
        throw new Error(`Delegate at most ${MAX_DELEGATE_ITEMS} items per call`)
      const runs = items.length || 1
      if (parent.root.delegatedRuns + runs > MAX_RUNS_PER_CHAT)
        throw new Error(`At most ${MAX_RUNS_PER_CHAT} delegated runs are allowed per root chat`)

      const target = resolveTargetAgent(agentName)
      if (!target) {
        const available = AgentRegistry.getInstance()
          .list({ includeUtility: true })
          .map((a) => a.name)
          .join(', ')
        throw new Error(`Agent "${agentName}" not found. Available: ${available || 'none'}`)
      }

      // Reserve before any await so concurrent branches share the same budget.
      parent.root.delegatedRuns += runs
      const run = new DelegateRun({
        agent: target,
        task,
        items,
        batchSize,
        parent,
        parentToolCallId: toolCallId,
        signal,
        onProgress: (completed, total) => {
          parent.updateDelegateProgress(`${target.name}: ${completed}/${total}`)
        },
      })

      // Recorded on the tool call before the work starts, so the branch can be opened while it
      // is still running rather than only once it finishes.
      parent.attachSubAgentRun(toolCallId, {
        runId: run.runId,
        agentId: target.id,
        agentName: target.name,
        path: run.path,
        status: 'running',
        branchCount: items.length || 1,
      })

      const result = await run.run()

      parent.attachSubAgentRun(toolCallId, {
        runId: run.runId,
        agentId: target.id,
        agentName: target.name,
        path: run.path,
        status: result.status,
        branchCount: result.branches.length,
      })

      return { content: [{ type: 'text', text: summarise(target.name, result.branches) }] }
    },
  }
  return describedLazily(tool, buildDescription)
}

function summarise(agentName: string, branches: RunBranch[]): string {
  const done = branches.filter((b) => b.status === 'done')
  const failed = branches.filter((b) => b.status === 'error')
  const aborted = branches.filter((b) => b.status === 'aborted')

  // A single branch is not a batch; reporting "1/1 succeeded" reads like a machine.
  if (branches.length === 1) {
    const only = branches[0]
    if (only.status === 'done') return only.result || '(the sub-agent returned nothing)'
    return `${agentName} did not finish: ${only.error || only.status}`
  }

  const lines = [`## ${agentName}: ${done.length}/${branches.length} succeeded`]
  if (aborted.length) lines.push(`${aborted.length} aborted`)

  if (done.length) {
    lines.push('\n### Completed:')
    for (const branch of done) {
      // Whole, as for a single task: what is too long to send is paged by the result store.
      const text = branch.result || '(the sub-agent returned nothing)'
      lines.push(`- **${truncate(branch.item)}**: ${text}`)
    }
  }

  if (failed.length) {
    lines.push('\n### Failed:')
    for (const branch of failed) {
      lines.push(`- **${truncate(branch.item)}**: ${branch.error || 'Unknown error'}`)
    }
  }

  if (aborted.length) {
    lines.push('\n### Aborted before finishing:')
    for (const branch of aborted) lines.push(`- **${truncate(branch.item)}**`)
  }

  return lines.join('\n')
}

function truncate(item: string): string {
  return item.length > 80 ? `${item.slice(0, 80)}...` : item
}
