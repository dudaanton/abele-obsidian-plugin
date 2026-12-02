import { expect, it } from 'vitest'
import { ChannelError } from '@abele/channel-protocol'
import { worktreeBusy } from '@/node/worktreeBusy'

it('identifies the sessions and other holders of the selected worktree only', () => {
  const target = { id: 'sample-worktree', projectId: 'sample-project' }
  const model = {
    sessions: {
      value: [
        { target, session: { session_id: 'sample-session', title: 'Sample chat' } },
        {
          target: { ...target, id: 'other-worktree' },
          session: { session_id: 'other-session', title: 'Other chat' },
        },
      ],
    },
  }
  expect(
    worktreeBusy(
      new ChannelError('resource_busy', 'Busy', { holders: [{ label: 'Language server' }] }),
      model as never,
      target as never
    )
  ).toEqual({
    sessions: [{ id: 'sample-session', title: 'Sample chat' }],
    labels: ['Sample chat', 'Language server'],
  })
  expect(
    worktreeBusy(new ChannelError('rate_limit'), model as never, target as never)
  ).toBeUndefined()
  expect(
    worktreeBusy(
      new ChannelError('resource_busy', 'resource_busy', {
        holder: 'execution',
        session_id: 'remote-session',
        title: 'Build chat',
      }),
      model as never,
      target as never
    )
  ).toEqual({
    sessions: [
      { id: 'sample-session', title: 'Sample chat' },
      { id: 'remote-session', title: 'Build chat' },
    ],
    labels: ['Sample chat', 'Build chat'],
  })
})
it('explains structured node blockers and offers their sessions', () => {
  const target = { id: 'tree', projectId: 'project' }
  const model = { sessions: { value: [] } }
  const busy = worktreeBusy(
    new ChannelError('resource_busy', 'resource_busy', {
      reason: 'workspace_leased',
      holders: [
        {
          reason: 'managed_workspaces',
          workspace_id: 'workspace',
          name: 'feature/sample',
          path: '/sample/worktree',
          state: 'ready',
        },
        {
          reason: 'workspace_leased',
          workspace_id: 'workspace',
          session_id: 'chat',
          title: 'Sample chat',
          path: '/sample/worktree',
        },
        {
          reason: 'deletion_reserved',
          worktree_id: 'tree',
          operation_id: 'delete',
          path: '/sample/worktree',
        },
      ],
    }),
    model as never,
    target as never
  )
  expect(busy?.sessions).toEqual([{ id: 'chat', title: 'Sample chat' }])
  expect(busy?.labels.join(' ')).toContain('feature/sample')
  expect(busy?.labels.join(' ')).toContain('Sample chat')
  expect(busy?.labels.join(' ')).toContain('deletion')
})
