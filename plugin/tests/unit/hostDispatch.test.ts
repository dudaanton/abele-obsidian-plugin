import { expect, it, vi } from 'vitest'
import { dispatchHostRead } from '@/ai/tools/node/hostDispatch'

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
