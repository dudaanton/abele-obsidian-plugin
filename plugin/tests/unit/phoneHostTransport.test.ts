import { afterEach, expect, it, vi } from 'vitest'
import { runInNewContext } from 'node:vm'
import { get } from 'node:http'

const phone = vi.hoisted(() => ({
  exposeToPhone: vi.fn(async () => vi.fn(async () => {})),
  installPhoneHost: vi.fn(),
  phoneEval: vi.fn(),
  driverAsync: vi.fn(),
  driver: vi.fn(() => '{"alert":null}'),
}))
vi.mock('../e2e/helpers/phone', async (original) => {
  const actual = await original<typeof import('../e2e/helpers/phone')>()
  return { ...actual, ...phone }
})

import { startHost, stopHost, assertPhoneHostTransport } from '../e2e/helpers/phoneHost'

it('uses the asynchronous driver for the native alert endpoint', async () => {
  phone.driverAsync.mockResolvedValueOnce('{"type":"string","value":"ready"}')
  phone.driverAsync.mockResolvedValueOnce('{"alert":null}')
  await startHost()
  const url = `http://127.0.0.1:${process.env.ABELE_PHONE_HOST_PORT}/alert-check`
  const body = await new Promise<string>((resolve, reject) => {
    get(url, (response) => {
      let raw = ''
      response.on('data', (chunk) => {
        raw += String(chunk)
      })
      response.on('end', () => resolve(raw))
    }).on('error', reject)
  })
  expect(JSON.parse(body)).toEqual({ dismissed: false })
  expect(phone.driverAsync).toHaveBeenLastCalledWith(['alert'], 10_000)
  expect(phone.driver).not.toHaveBeenCalled()
})

it('answers unreachable before the eval deadline when the native request never settles', async () => {
  vi.useFakeTimers()
  process.env.ABELE_PHONE_HOST_PORT = '54321'
  phone.driverAsync.mockImplementation(async (args: string[]) => {
    const value = await runInNewContext(args.at(-1)!, {
      requestUrl: () => new Promise(() => {}),
      setTimeout,
      clearTimeout,
    })
    return JSON.stringify({ type: typeof value, value })
  })
  try {
    const probe = assertPhoneHostTransport()
    const rejected = expect(probe).rejects.toThrow(/page cannot reach the host.*54321.*HTTP deadline/)
    await vi.advanceTimersByTimeAsync(4000)
    await rejected
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    delete process.env.ABELE_PHONE_HOST_PORT
    vi.useRealTimers()
  }
})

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
      setTimeout,
      clearTimeout,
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
