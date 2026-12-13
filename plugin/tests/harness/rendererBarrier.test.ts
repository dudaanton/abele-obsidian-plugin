import { expect, it, vi } from 'vitest'
import { RendererBarrier } from '../e2e/helpers/rendererBarrier'

function fixture() {
  let time = 0
  const read = vi.fn(() => false)
  const recover = vi.fn()
  const barrier = new RendererBarrier({
    now: () => time,
    pause: (ms) => {
      time += ms
    },
  })
  return { barrier, read, recover }
}

it('blocks the next eval until the exact new renderer and API handshake is ready', () => {
  const { barrier, read, recover } = fixture()
  read.mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValue(true)
  barrier.invalidate('sample-vault', 'reload sample-request', read, recover, 1000)
  barrier.wait('other-vault', 1000)
  expect(read).not.toHaveBeenCalled()
  barrier.wait('sample-vault', 1000)
  expect(read).toHaveBeenCalledTimes(3)
  expect(recover).not.toHaveBeenCalled()
  barrier.wait('sample-vault', 1000)
  expect(read).toHaveBeenCalledTimes(3)
})

it('allows exactly one bounded recovery, without replaying the original operation', () => {
  const { barrier, read, recover } = fixture()
  recover.mockImplementation(() => read.mockReturnValue(true))
  barrier.invalidate('sample-vault', 'plugin reload', read, recover, 1000)
  barrier.wait('sample-vault', 1000)
  expect(recover).toHaveBeenCalledOnce()
})

it('retains the last probe failure, poisons only its vault, and never resets the deadline', () => {
  const { barrier, read, recover } = fixture()
  const cause = new Error('sample renderer unavailable')
  read.mockImplementation(() => {
    throw cause
  })
  barrier.invalidate('sample-vault', 'plugin reload', read, recover, 1000)
  expect(() => barrier.wait('sample-vault', 1000)).toThrow(/sample-vault.*plugin reload.*recovery/)
  expect(recover).toHaveBeenCalledOnce()
  expect(() => barrier.wait('sample-vault', 1000)).toThrow(/sample renderer unavailable/)
  expect(recover).toHaveBeenCalledOnce()
  expect(() => barrier.wait('other-vault', 1000)).not.toThrow()
})
