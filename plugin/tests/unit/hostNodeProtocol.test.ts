import { expect, it, vi } from 'vitest'
import { RecordSchema } from '@abele/channel-protocol'
import { HostMethodSchemas, HostResultSchemas, type HostMethod } from '@abele/node-protocol'
import { HostClient, HOST_METHODS, negotiatedHost } from '@abele/node-client'
import goldenFrames from './fixtures/host-v1/frames.json'

const fixtures = goldenFrames as {
  request: { method: string; params: unknown }
  success: { result: unknown }
  failure: unknown
}[]

it('cross-parses the golden host v1 requests and responses', async () => {
  expect(fixtures.map(({ request }) => request.method).sort()).toEqual(
    Object.keys(HostMethodSchemas).sort()
  )
  for (const fixture of fixtures) {
    const method = fixture.request.method as HostMethod
    RecordSchema.parse(fixture.request)
    RecordSchema.parse(fixture.success)
    RecordSchema.parse(fixture.failure)
    const params = HostMethodSchemas[method].parse(fixture.request.params)
    expect(HostMethodSchemas[method].safeParse({ ...params, node: 'other' }).success).toBe(false)
    expect(HostResultSchemas[method].parse(fixture.success.result)).toEqual(fixture.success.result)
    const send = vi.fn().mockResolvedValue(fixture.success.result)
    await expect(new HostClient(send).call(method, params)).resolves.toEqual(fixture.success.result)
    expect(send).toHaveBeenCalledExactlyOnceWith(method, params)
  }
})

it('requires the complete host method set and a valid description', () => {
  const host_v1 = { os: 'linux', shell: '/bin/sh', home: '/sample-host/work' }
  expect(negotiatedHost({ methods: HOST_METHODS, capabilities: { host_v1 } })).toEqual(host_v1)
  expect(
    negotiatedHost({ methods: HOST_METHODS.slice(1), capabilities: { host_v1 } })
  ).toBeUndefined()
  expect(negotiatedHost({ methods: HOST_METHODS, capabilities: {} })).toBeUndefined()
})
