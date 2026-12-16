import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
const fake = vi.hoisted(() => ({ sync: vi.fn(), async: vi.fn(), spawn: vi.fn() }))
vi.mock('node:child_process', () => ({
  default: { execFileSync: fake.sync, execFile: fake.async, spawn: fake.spawn },
  execFileSync: fake.sync,
  execFile: fake.async,
  spawn: fake.spawn,
}))
import { exposeToPhone } from '../e2e/helpers/phone'

it('waits for the page route and keeps the reverse until the consumer stops it', async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    kill: vi.fn(),
  })
  child.kill.mockImplementation(() => {
    child.emit('exit', 0)
    return true
  })
  fake.spawn.mockReturnValue(child)
  fake.sync.mockReturnValue('{"reverse":[12345]}')
  let finish: ((error: null, result: string, stderr: string) => void) | undefined
  fake.async.mockImplementation((_driver, _args, _options, done) => {
    finish = done
  })
  let ready = false
  const starting = exposeToPhone(12345).then((stop) => {
    ready = true
    return stop
  })
  await Promise.resolve()
  expect(ready).toBe(false)
  expect(fake.async).toHaveBeenCalledOnce()
  expect(fake.async.mock.calls[0][1].at(-1)).toContain('requestUrl')
  finish!(null, '{"type":"boolean","value":true}', '')
  const stop = await starting
  expect(child.kill).not.toHaveBeenCalled()
  await stop()
  expect(child.kill).toHaveBeenCalledOnce()
})

it('closes the owned reverse when the registered route never answers HTTP', async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    kill: vi.fn(),
  })
  child.kill.mockImplementation(() => {
    child.emit('exit', 0)
    return true
  })
  fake.spawn.mockReturnValue(child)
  fake.sync.mockReturnValue('{"reverse":[12346]}')
  fake.async.mockImplementation((_driver, _args, _options, done) =>
    done(null, '{"type":"boolean","value":false}', '')
  )
  await expect(exposeToPhone(12346, -1)).rejects.toThrow('did not open port')
  expect(child.kill).toHaveBeenCalledOnce()
})
