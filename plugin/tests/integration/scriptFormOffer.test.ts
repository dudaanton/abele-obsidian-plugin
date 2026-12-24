/**
 * An agent that may run a script may answer the form it stops on: `answer_form` comes with any
 * allowed `script_<name>` and has no mode of its own to find.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatService } from '@/ai/ChatService'
import { ChatSession } from '@/ai/ChatSession'
import { boundRunToParent } from '@/ai/DelegateRun'
import { subAgentRefusal, runScopeFor } from '@/ai/SubAgentRunner'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import type { AgentTool } from '@/ai/client'
import { createAgentTools } from '@/ai/tools'
import { DEFAULT_AI_SETTINGS, type ToolMode } from '@/ai/types'
import { NodeObsidianAdapter } from '@/node/NodeObsidianAdapter'
import { ScriptService } from '@/scripting/ScriptService'
import type { ParsedScript } from '@/scripting/types'
import { AbeleConfig } from '@/services/AbeleConfig'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'
import { useVault } from '../helpers/testEnv'

function agentWith(toolModes: Record<string, ToolMode>, extra = {}) {
  const registry = AgentRegistry.getInstance()
  const agent = registry.create({ name: 'Sample agent', toolModes, ...extra })
  registry.setDefault(agent.id)
  return agent
}

const toolsOf = (session: ChatSession) =>
  (session as unknown as { getTools(): AgentTool[] }).getTools()
const names = (session: ChatSession) => toolsOf(session).map((tool) => tool.name)
const call = async (session: ChatSession, name: string) =>
  (
    await toolsOf(session)
      .find((tool) => tool.name === name)!
      .execute('call', {})
  ).content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('')
const chat = () => new ChatSession(ChatService.getInstance())

destroyChatsAfterEach()
beforeEach(() => {
  useVault([])
  ScriptService.destroy()
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    agents: [],
    defaultAgentId: '',
    scriptsEnabled: true,
  }
  const script: ParsedScript = {
    path: 'Scripts/Card.js',
    meta: { name: 'Card', description: '', params: [], tool: true },
    code: '',
    commandId: 'abele-script-card',
  }
  vi.spyOn(ScriptService.getInstance(), 'getEnabledToolScripts').mockReturnValue([script])
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('being offered the answer', () => {
  it.each(['ask', 'auto'] as const)('comes with one script at %s and nothing else', (mode) => {
    agentWith({ script_card: mode }, { toolDiscovery: 'all-at-once' })
    const session = chat()
    expect(names(session)).toEqual(expect.arrayContaining(['script_card', 'answer_form']))
    expect(session.getToolMode('answer_form')).toBe('auto')
    expect(session.needsApproval('answer_form')).toBe(false)
  })

  it.each(['off', 'ask', 'auto'] as const)('takes no notice of a saved %s', (saved) => {
    agentWith({ script_card: 'ask', answer_form: saved }, { toolDiscovery: 'all-at-once' })
    const session = chat()
    expect(names(session)).toContain('answer_form')
    expect(session.needsApproval('answer_form')).toBe(false)
  })

  it('is not there with no script allowed, whatever was saved for it', () => {
    agentWith(
      { script_card: 'off', script_api_docs: 'auto', create_script: 'auto', answer_form: 'auto' },
      { toolDiscovery: 'all-at-once' }
    )
    const session = chat()
    expect(names(session)).not.toContain('answer_form')
    expect(session.getToolMode('answer_form')).toBe('off')
  })

  it('is not there for a script that is allowed but gone', () => {
    agentWith({ script_removed: 'auto' }, { toolDiscovery: 'all-at-once' })
    expect(names(chat())).not.toContain('answer_form')
  })

  it('waits in the same section as the scripts', async () => {
    agentWith({ script_card: 'auto' }, { toolDiscovery: 'sections' })
    const session = chat()
    expect(names(session)).not.toContain('answer_form')
    expect(await call(session, 'open_scripts')).toContain('- answer_form:')
    session.inheritToolSections(['scripts'])
    expect(names(session)).toEqual(expect.arrayContaining(['script_card', 'answer_form']))
  })

  it('reaches a delegated run with its script', () => {
    agentWith({ script_card: 'auto' }, { toolDiscovery: 'all-at-once' })
    const parent = chat()
    const child = new ChatSession(ChatService.getInstance(), undefined, {
      kind: 'run',
      depth: 1,
      root: parent,
    })
    boundRunToParent(child, parent)
    expect(names(child)).toContain('answer_form')
    expect(child.needsApproval('answer_form')).toBe(false)
  })

  it('is left out where a hosted run may not run the script itself', () => {
    agentWith({ script_card: 'ask' }, { toolDiscovery: 'all-at-once' })
    const session = new ChatSession(ChatService.getInstance(), undefined, {
      kind: 'run',
      toolCeiling: (tool) => tool.name !== 'script_card',
    })
    expect(names(session)).not.toContain('answer_form')
  })

  it('reaches an agent a script starts', () => {
    const agent = agentWith({ script_card: 'auto', answer_form: 'off' })
    const offered = AgentRegistry.getInstance().filterTools(agent, createAgentTools())
    expect(offered.map((tool) => tool.name)).toContain('answer_form')
    expect(subAgentRefusal('answer_form', {}, agent, runScopeFor(agent))).toBeNull()
    const without = agentWith({ answer_form: 'auto' })
    expect(subAgentRefusal('answer_form', {}, without, runScopeFor(without))).toMatch(/not enabled/)
  })
})

describe('an agent on a node', () => {
  it('has it with a script, whatever was saved for it', () => {
    const agent = agentWith(
      { script_card: 'ask', answer_form: 'off' },
      { node: { id: 'sample-node', provider: 'sample' } }
    )
    const adapter = new NodeObsidianAdapter(agent.id, 'revision-1', async () => [])
    expect(adapter.tools().find((tool) => tool.name === 'answer_form')?.mode).toBe('auto')
    adapter.destroy()
  })

  it('is not offered it without a script', () => {
    const agent = agentWith(
      { answer_form: 'auto' },
      { node: { id: 'sample-node', provider: 'sample' } }
    )
    const adapter = new NodeObsidianAdapter(agent.id, 'revision-1', async () => [])
    expect(adapter.tools().find((tool) => tool.name === 'answer_form')?.mode).toBe('off')
    adapter.destroy()
  })
})
