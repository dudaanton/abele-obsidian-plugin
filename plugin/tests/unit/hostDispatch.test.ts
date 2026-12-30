import { expect, it, vi } from 'vitest'
import { dispatchHostRead, resolveHostReadConnection } from '@/ai/tools/node/hostDispatch'
import type { NodeAgentHost } from '@/ai/tools/node/call'
import type { NodeScopeChat } from '@/ai/nodeScope'

it('routes by stable host identity and rejects unissued arguments', async () => {
  const grant = { kind: 'host', node_id: 'sample-node', access: 'run' } as const
  const receipt = { cwd: '/sample', path: '/sample', entries: [] }
  const call = vi.fn().mockResolvedValue(receipt)
  const check = vi.fn()
  const resolve = vi.fn(() => ({ client: { call }, check }))
  const options = { grants: [grant], mixed: false, chatId: 'sample-chat', resolve }
  await expect(dispatchHostRead('ls', {}, options)).resolves.toEqual(receipt)
  expect(resolve).toHaveBeenCalledWith('sample-node')
  expect(call).toHaveBeenCalledExactlyOnceWith('host.v1.ls', { chat_id: 'sample-chat', cwd: '~' })
  expect(check).toHaveBeenCalledTimes(2)
  await expect(dispatchHostRead('ls', { node: 'label' }, options)).rejects.toThrow()
  await expect(dispatchHostRead('ls', {}, { ...options, mixed: true })).rejects.toThrow()
  await expect(dispatchHostRead('ls', { chat_id: 'other' }, options)).rejects.toThrow()
  expect(call).toHaveBeenCalledTimes(1)
})

it('invalidates an in-flight host response when connection authorization changes', async () => {
  const grant = { kind: 'host', node_id: 'sample-node', access: 'run' } as const
  const scopeGuard = vi.fn()
  const connection = {
    principal: () => 'sample-principal',
    authorizationGeneration: 1,
    client: {
      connected: true,
      hostDescription: { os: 'linux' },
      host: {
        call: vi.fn(async () => {
          connection.authorizationGeneration++
          return { cwd: '/sample', path: '/sample', entries: [] }
        }),
      },
    },
  }
  const guardHost = vi.fn(() => scopeGuard)
  const host = {
    connection: () => ({ ...connection }),
    ledger: { guardHost },
  } as unknown as NodeAgentHost
  const chat = {} as NodeScopeChat
  await expect(
    dispatchHostRead(
      'ls',
      {},
      {
        grants: [grant],
        mixed: false,
        chatId: 'sample-chat',
        resolve: (node) => resolveHostReadConnection(host, chat, node),
      }
    )
  ).rejects.toThrow('Node connection changed')
  expect(guardHost).toHaveBeenCalledWith(chat, 'sample-node', 'sample-principal')
  expect(scopeGuard).toHaveBeenCalledTimes(2)
})
