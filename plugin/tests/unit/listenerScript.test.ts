import { expect, it, vi } from 'vitest'
import { buildScriptContext } from '@/scripting/ScriptContext'
import { compile } from '@/scripting/scriptCompiler'
import { request } from '@/helpers/http'
import { approveScriptKeyRequest } from '@/secrets/requestApproval'
import { useVault } from '../helpers/testEnv'

vi.mock('@/helpers/http', () => ({ request: vi.fn(), checkRequest: () => [] }))
vi.mock('@/secrets/requestApproval', () => ({ approveScriptKeyRequest: vi.fn() }))

it('passes private call parameters through the compiler and only offers interactive consent once', async () => {
  useVault([])
  const run = compile('return listener.fetch("https://sample.invalid/"+listener.params.key)')
  const call = (key: string, interactive: boolean) =>
    run(
      buildScriptContext({
        params: {},
        background: true,
        signal: new AbortController().signal,
        logs: [],
        listener: { op: 'poll', uuid: key, device: 'desktop', params: { key }, interactive },
      })
    )
  vi.mocked(request).mockResolvedValue({ status: 200, headers: {}, text: 'sample' } as never)
  await call('sample-a', true)
  await call('sample-b', false)
  expect(approveScriptKeyRequest).toHaveBeenCalledOnce()
  expect(vi.mocked(request).mock.calls.map(([r]) => r.url)).toEqual([
    'https://sample.invalid/sample-a',
    'https://sample.invalid/sample-b',
  ])
  vi.mocked(request).mockResolvedValue({
    status: 409,
    headers: { 'Retry-After': '60' },
    text: '',
  } as never)
  await expect(call('sample-a', false)).rejects.toMatchObject({ status: 409, delay: '60' })
  vi.mocked(request).mockRejectedValue(new Error('offline'))
  await expect(call('sample-a', false)).rejects.toMatchObject({ status: 0 })
})
