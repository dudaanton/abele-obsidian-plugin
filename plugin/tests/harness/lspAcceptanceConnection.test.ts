import { expect, it, vi } from 'vitest'
import { waitForPairedConnection } from '../e2e/helpers/waitForPairedConnection'

// The acceptance test embeds this function in the app rather than importing it there.
const browserWait: typeof waitForPairedConnection = new Function(
  `return (${waitForPairedConnection.toString()})`
)()

it('waits for admission when the first handshake times out on a busy host', async () => {
  vi.useFakeTimers()
  try {
    const state = { value: 'offline' }
    const connect = vi
      .fn()
      .mockRejectedValueOnce(new Error('connection_timeout'))
      .mockImplementationOnce(async () => {
        state.value = 'connected'
      })
    const result = browserWait({ state, connect }, 1000)
    await vi.advanceTimersByTimeAsync(250)
    await result
    expect(connect).toHaveBeenCalledTimes(2)
    expect(state.value).toBe('connected')
  } finally {
    vi.useRealTimers()
  }
})

it('does not reconnect an already admitted connection', async () => {
  const connect = vi.fn()
  await browserWait({ state: { value: 'connected' }, connect })
  expect(connect).not.toHaveBeenCalled()
})

it('does not accept a connect promise as readiness before admission', async () => {
  vi.useFakeTimers()
  try {
    const state = { value: 'connecting' }
    const connect = vi.fn().mockResolvedValue(undefined)
    const result = browserWait({ state, connect }, 1000)
    const rejected = expect(result).rejects.toThrow('Paired connection not ready')
    await vi.advanceTimersByTimeAsync(1000)
    await rejected
  } finally {
    vi.useRealTimers()
  }
})

it('keeps a persistent connection failure bounded', async () => {
  vi.useFakeTimers()
  try {
    const connect = vi.fn().mockRejectedValue(new Error('connection_timeout'))
    const result = waitForPairedConnection({ state: { value: 'offline' }, connect }, 1000)
    const rejected = expect(result).rejects.toThrow(
      'Paired connection not ready after 1000 ms: connection_timeout'
    )
    await vi.advanceTimersByTimeAsync(1000)
    await rejected
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it('fails immediately on a connection regression other than a handshake timeout', async () => {
  const connect = vi.fn().mockRejectedValue(new Error('device_identity_mismatch'))
  await expect(waitForPairedConnection({ state: { value: 'offline' }, connect })).rejects.toThrow(
    'device_identity_mismatch'
  )
  expect(connect).toHaveBeenCalledTimes(1)
})
