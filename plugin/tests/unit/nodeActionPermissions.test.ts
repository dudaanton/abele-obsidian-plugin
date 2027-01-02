// Node instructions also require the ordinary Delegate permission.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { createAgent } from '@/ai/agents/types'
import { DelegationTaskInputSchema, DelegationStorageSchema } from '@/node/delegation'
import { ChatSession } from '@/ai/ChatSession'
import { ScopeResolver } from '@/ai/ScopeResolver'
import { ChatMetadataIntent } from '@/ai/session/ChatMetadataIntent'
import { ordinaryNeedsApproval } from '@/ai/ordinaryToolPolicy'
import { agentChoices, nodeProviders } from '@/node/providers'
import {
  nodeActionModes,
  localNodeActionModes,
  saveLocalNodeActionModes,
  requireNodeActionPermission,
} from '@/ai/nodeActionPermissions'
import { ref } from 'vue'
import { useVault } from '../helpers/testEnv'
beforeEach(() => {
  useVault([])
})
afterEach(() => vi.unstubAllGlobals())
it('combines Delegate with folder access for offering and execution in every chat mode', () => {
  for (const access of ['read', 'edit', 'run'] as const)
    for (const delegate of ['off', 'ask', 'auto'] as const)
      for (const mode of ['confirm-all', 'allow-edit', 'allow-all'] as const) {
        const scope = [{ kind: 'node' as const, node_id: 'sample-node', access }]
        const session = {
          overrides: ref({ nodeScope: scope }),
          effectiveNodeScope: scope,
          toolModes: ref({ delegate }),
          permissionMode: ref(mode),
          getToolPermissionKey: (name: string) => name,
          getToolMode(name: string): 'off' | 'ask' | 'auto' {
            return ChatSession.prototype.getToolMode.call(this as unknown as ChatSession, name)
          },
          needsApproval(name: string): boolean {
            return ordinaryNeedsApproval(
              {
                permissionMode: mode,
                toolModes: { delegate },
                getToolMode: (tool) => this.getToolMode(tool),
                outOfScopePath: () => null,
                bookAnchored: false,
                skillNeedsApproval: () => false,
              },
              name
            )
          },
        }
        for (const name of ['node_delegate', 'node_delegation_send']) {
          const enabled = access === 'run' && delegate !== 'off'
          expect(session.getToolMode(name)).toBe(enabled ? delegate : 'off')
          expect(session.needsApproval(name)).toBe(session.needsApproval('delegate'))
          for (const approved of [false, true]) {
            const invoke = () =>
              requireNodeActionPermission(session as unknown as ChatSession, name, approved)
            if (!enabled) expect(invoke).toThrow(/off|Delegate/)
            else if (delegate === 'ask' && !approved) expect(invoke).toThrow(/approval/)
            else expect(invoke).not.toThrow()
          }
        }
      }
})
const actions = [
  'node_delegate',
  'node_delegations',
  'node_delegation_send',
  'node_delegation_status',
  'node_delegation_cancel',
  'node_command_run',
  'node_command_status',
  'node_command_cancel',
  'node_git_integrate',
]
it('defaults every node action off', () => {
  const agent = createAgent()
  for (const name of actions) {
    expect(DEFAULT_AI_SETTINGS.toolModes[name]).toBe('off')
    expect(agent.toolModes[name]).toBe('off')
  }
})
it('requires approval for Ask actions and refuses Off even with an old approval', () => {
  const session = {
    overrides: ref({ nodeScope: [{ kind: 'node', node_id: 'sample-node', access: 'run' }] }),
    getToolMode: () => 'ask',
  } as unknown as ChatSession
  for (const name of actions) {
    if (
      [
        'node_delegations',
        'node_delegation_status',
        'node_command_status',
        'node_command_run',
        'node_git_integrate',
      ].includes(name)
    )
      expect(() => requireNodeActionPermission(session, name)).not.toThrow()
    else expect(() => requireNodeActionPermission(session, name)).toThrow(/approval/)
    expect(() => requireNodeActionPermission(session, name, true)).not.toThrow()
  }
  session.getToolMode = () => 'off'
  session.overrides.value.nodeScope = []
  for (const name of actions)
    expect(() => requireNodeActionPermission(session, name, true)).toThrow(/off/)
})
it('leaves the exact integration approval to the node in Ask mode without a duplicate card', () => {
  const policy = {
    permissionMode: 'confirm-all' as const,
    toolModes: {},
    getToolMode: () => 'ask' as const,
    outOfScopePath: () => null,
    bookAnchored: false,
    skillNeedsApproval: () => false,
  }
  expect(ordinaryNeedsApproval(policy, 'node_git_integrate')).toBe(false)
})
it('retains Delegate approval in bypass', () => {
  // Vault chats and node agents share this evaluator.
  const policy = {
    permissionMode: 'allow-all' as const,
    toolModes: {},
    getToolMode: () => 'ask' as const,
    outOfScopePath: () => null,
    bookAnchored: false,
    skillNeedsApproval: () => false,
  }
  for (const name of actions.filter(
    (n) =>
      ![
        'node_delegations',
        'node_delegation_status',
        'node_command_status',
        'node_command_run',
        'node_git_integrate',
      ].includes(n)
  ))
    expect(ordinaryNeedsApproval(policy, name)).toBe(
      ['node_delegate', 'node_delegation_send'].includes(name)
    )
  for (const name of ['node_git_commit', 'node_worktree_remove'])
    expect(ordinaryNeedsApproval(policy, name)).toBe(false)
  const chat = {
    overrides: ref({ nodeScope: [{ kind: 'node', node_id: 'sample-node', access: 'run' }] }),
    getToolMode: () => 'ask',
    permissionMode: ref('allow-all'),
  } as unknown as ChatSession
  for (const name of actions) {
    if (['node_delegate', 'node_delegation_send'].includes(name))
      expect(() => requireNodeActionPermission(chat, name)).toThrow(/approval/)
    else expect(() => requireNodeActionPermission(chat, name)).not.toThrow()
  }
  chat.getToolMode = () => 'off'
  chat.overrides.value.nodeScope = []
  for (const name of actions) expect(() => requireNodeActionPermission(chat, name)).toThrow(/off/)
})
it('lets listing, status and cancel tools follow the tool that started the work', () => {
  const off = nodeActionModes({}, {}, {})
  for (const name of actions) expect(off[name] ?? 'off').toBe('off')
  const on = nodeActionModes(
    {},
    { node_delegate: 'ask', node_command_run: 'auto', node_delegation_status: 'off' },
    {}
  )
  for (const name of [
    'node_delegations',
    'node_delegation_status',
    'node_delegation_cancel',
    'node_command_status',
    'node_command_cancel',
  ])
    expect(on[name]).toBe('auto')
  expect(on.node_git_integrate ?? 'off').toBe('off')
  const stale = nodeActionModes({}, { node_command_status: 'auto', node_command_cancel: 'ask' }, {})
  expect(stale.node_command_status ?? 'off').toBe('off')
  expect(stale.node_command_cancel ?? 'off').toBe('off')
})
it.each(['off', 'ask', 'auto'] as const)('keeps delegation send in parent %s mode', (mode) => {
  const modes = nodeActionModes({}, { node_delegate: mode, node_delegation_send: 'auto' }, {})
  expect(modes.node_delegation_send).toBe(mode)
  const session = {
    overrides: ref({
      nodeScope: mode === 'off' ? [] : [{ kind: 'node', node_id: 'sample-node', access: 'run' }],
    }),
    permissionMode: ref(mode === 'auto' ? 'allow-all' : 'confirm-all'),
    getToolMode: (name: string) => (name === 'delegate' ? mode : modes[name]),
  } as unknown as ChatSession
  if (mode === 'auto')
    expect(() => requireNodeActionPermission(session, 'node_delegation_send')).not.toThrow()
  else
    expect(() => requireNodeActionPermission(session, 'node_delegation_send')).toThrow(
      mode === 'ask' ? /approval/ : /off/
    )
})
it('never offers the test provider', () => {
  expect(nodeProviders({ providers: [{ provider: 'fake', available: true }] })).toEqual([])
  expect(
    agentChoices([{ provider: 'fake', available: true, capabilities: {} }]).some(
      (p) => p.provider === 'fake'
    )
  ).toBe(false)
})
it('offers the test provider only in the existing test-sharing build', () => {
  vi.stubGlobal('__ABELE_TEST_SHARING__', true)
  const providers = nodeProviders({ providers: [{ provider: 'fake', available: true }] })
  expect(providers.map((p) => p.provider)).toEqual(['fake'])
  expect(agentChoices(providers).some((p) => p.provider === 'fake')).toBe(true)
  expect(
    DelegationTaskInputSchema.safeParse({
      task_key: 'sample-task',
      provider: 'fake',
      title: 'Sample task',
      text: 'Work',
    }).success
  ).toBe(true)
})
it('rejects new test-provider work while retaining old task records', () => {
  const input = {
    task_key: 'sample-task',
    provider: 'fake',
    title: 'Sample task',
    text: 'Sample work',
  }
  expect(DelegationTaskInputSchema.safeParse(input).success).toBe(false)
  expect(
    DelegationStorageSchema.safeParse({
      tasks: {
        sample: {
          parentId: 'sample-parent',
          input,
          request: {
            provider: 'fake',
            title: 'Sample task',
            text: 'Sample work',
            delegation_key: 'sample-key',
          },
        },
      },
    }).success
  ).toBe(true)
})
it('ignores imported chat and folder grants, and persists a local choice per agent', () => {
  expect(nodeActionModes({ node_delegate: 'auto' }, {}, {})).toEqual({})
  saveLocalNodeActionModes('sample-chat', 'sample-agent', { node_delegate: 'ask' })
  expect(localNodeActionModes('sample-chat', 'sample-agent').node_delegate).toBe('ask')
  expect(localNodeActionModes('sample-chat', 'other-agent').node_delegate).toBeUndefined()
  expect(nodeActionModes({}, {}, { node_delegate: 'ask' }).node_delegate).toBe('ask')
})
it('keeps an explicit scope removal across agent switches and clearing', () => {
  const session = {
    agentId: ref('first'),
    agent: ref(null),
    overrides: ref({ nodeScope: [] }),
    scopeResolver: new ScopeResolver(),
    syncScopeFromAgent() {},
    isOverridden: () => true,
    editOverrides: (ChatSession.prototype as unknown as { editOverrides: unknown }).editOverrides,
    persistence: { metadataIntent: new ChatMetadataIntent() },
  } as unknown as ChatSession
  ChatSession.prototype.bindAgent.call(session, 'second')
  expect(session.overrides.value.nodeScope).toEqual([])
  ChatSession.prototype.clearOverride.call(session, 'nodeScope')
  expect(session.overrides.value.nodeScope).toEqual([])
})
