import { expect, it } from 'vitest'
import { NodeScopeEntrySchema, NodeScopeLedger, type NodeScopeChat } from '@/ai/nodeScope'

it('keeps whole-computer access distinct from registered folder access', () => {
  const host = { kind: 'host', node_id: 'sample-node', access: 'run' }
  const registered = { kind: 'node', node_id: 'sample-node', access: 'read' }
  const session: NodeScopeChat = {
    nodeScopeIdentity: 'sample-chat',
    overrides: {
      value: {
        nodeScope: [NodeScopeEntrySchema.parse(host), NodeScopeEntrySchema.parse(registered)],
      },
    },
    conversationVersion: { value: 0 },
  }
  expect(NodeScopeEntrySchema.safeParse({ ...host, access: 'read' }).success).toBe(false)
  expect(NodeScopeEntrySchema.safeParse({ ...host, project_id: 'sample-project' }).success).toBe(
    false
  )
  const ledger = new NodeScopeLedger()
  expect(ledger.approvedEntries(session, 'sample-node', 'pin:1')).toEqual([host, registered])
  const target = {
    node_id: 'sample-node',
    project_id: 'sample-project',
    target: { kind: 'workspace' as const, workspace_id: 'sample-workspace' },
  }
  expect(() => ledger.guard(session, target, 'pin:1', 'run')).toThrow()
  const check = ledger.guardHost(session, 'sample-node', 'pin:1')
  session.overrides.value.nodeScope = [NodeScopeEntrySchema.parse(registered)]
  expect(check).toThrow()
  expect(() => ledger.guardHost(session, 'sample-node', 'pin:1')).toThrow()
  expect(() => ledger.guard(session, target, 'pin:1', 'read')).not.toThrow()
})
