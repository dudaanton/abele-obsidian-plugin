import { afterEach, expect, it, vi } from 'vitest'
import { runInNewContext } from 'node:vm'
import { get } from 'node:http'

const phone = vi.hoisted(() => ({
  exposeToPhone: vi.fn(async () => vi.fn(async () => {})),
  installPhoneHost: vi.fn(),
  phoneEval: vi.fn(),
  driverAsync: vi.fn(),
}))
vi.mock('../e2e/helpers/phone', async (original) => {
  const actual = await original<typeof import('../e2e/helpers/phone')>()
  return { ...actual, ...phone }
})

import { startHost, stopHost } from '../e2e/helpers/phoneHost'

afterEach(async () => {
  await stopHost()
  vi.clearAllMocks()
})

it('rejects a reverse whose status is ready but whose phone listener cannot reach the host', async () => {
  phone.phoneEval.mockReturnValue('Error: Request failed. Could not connect to the server.')
  phone.driverAsync.mockResolvedValue(JSON.stringify({ type: 'string', value: 'unreachable' }))
  await expect(startHost()).rejects.toThrow('Phone host infrastructure:')
  expect(phone.exposeToPhone).toHaveBeenCalledTimes(3)
  expect(phone.exposeToPhone.mock.calls[1][0]).not.toBe(phone.exposeToPhone.mock.calls[0][0])
})

it('rotates the host port after a refused phone probe', async () => {
  phone.phoneEval
    .mockReturnValueOnce('Error: Request failed. Could not connect to the server.')
    .mockReturnValueOnce('=> ready')
  phone.driverAsync
    .mockResolvedValueOnce(JSON.stringify({ type: 'string', value: 'unreachable' }))
    .mockResolvedValueOnce(JSON.stringify({ type: 'string', value: 'ready' }))
  await startHost()
  expect(phone.exposeToPhone).toHaveBeenCalledTimes(2)
  expect(phone.installPhoneHost).toHaveBeenCalledOnce()
})

it('keeps the host event loop free while the page waits for its health response', async () => {
  phone.phoneEval.mockImplementation(() => {
    throw new Error('Synchronous page evaluation blocks the host HTTP listener')
  })
  phone.driverAsync.mockImplementation(async (args: string[]) => {
    const value = await runInNewContext(args[args.length - 1], {
      requestUrl: ({ url }: { url: string }) =>
        new Promise((resolve, reject) => {
          get(url, (response) => {
            let body = ''
            response.on('data', (chunk) => {
              body += String(chunk)
            })
            response.on('end', () =>
              resolve({ status: response.statusCode, json: JSON.parse(body) })
            )
            response.on('error', reject)
          }).on('error', reject)
        }),
    })
    return JSON.stringify({ type: 'string', value })
  })
  await startHost()
  expect(phone.exposeToPhone).toHaveBeenCalledOnce()
  expect(phone.installPhoneHost).toHaveBeenCalledOnce()
})
