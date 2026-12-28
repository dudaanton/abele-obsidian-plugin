import { afterEach, expect, it, vi } from 'vitest'
import { nodeStartup } from '../e2e/helpers/nodeStartup'

afterEach(() => vi.useRealTimers())
it('allows a cold daemon to start after the old ten second deadline', async () => {
  vi.useFakeTimers()
  let output = ''
  const pending = nodeStartup(() => ({ output, errors: '', exited: false }))
  const check = expect(pending).resolves.toContain('"listening"')
  setTimeout(() => {
    output = '{"event":"listening","port":12345}\n'
  }, 15_000)
  await vi.advanceTimersByTimeAsync(15_100)
  await check
})
it('reports elapsed time and both streams when the startup deadline expires', async () => {
  vi.useFakeTimers()
  const pending = nodeStartup(() => ({
    output: 'loading runtime',
    errors: 'sample diagnostic',
    exited: false,
  }))
  const check = expect(pending).rejects.toThrow(
    /60000 ms.*stdout: loading runtime.*stderr: sample diagnostic/s
  )
  await vi.advanceTimersByTimeAsync(60_100)
  await check
})
it('reports an early process exit without waiting for the deadline', async () => {
  await expect(
    nodeStartup(() => ({ output: '', errors: 'sample failure', exited: true }))
  ).rejects.toThrow(/exited.*stderr: sample failure/s)
})

it('waits for the complete listening record when stdout arrives in chunks', async () => {
  vi.useFakeTimers()
  let output = '{"event":"listening",'
  const pending = nodeStartup(() => ({ output, errors: '', exited: false }), 1000)
  const check = expect(pending).resolves.toContain('"port":12345')
  setTimeout(() => {
    output += '"port":12345}\n'
  }, 100)
  await vi.advanceTimersByTimeAsync(150)
  await check
})
