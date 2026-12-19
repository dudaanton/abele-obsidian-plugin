// @vitest-environment node
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
const fake = vi.hoisted(() => ({ expose: vi.fn(), stop: vi.fn(async () => {}) }))
vi.mock('../e2e/helpers/target', () => ({ onPhone: () => true }))
vi.mock('../e2e/helpers/phone', async (original) => ({
  ...(await original<typeof import('../e2e/helpers/phone')>()),
  exposeToPhone: fake.expose,
}))
import { startFakeGithub } from '../e2e/helpers/githubLive'
import { startCalendarProcess } from '../e2e/helpers/calendarProcess'
import { rebindFixtureProcess, stopFixtureProcess } from '../e2e/helpers/fixtureRebind'

afterEach(() => vi.clearAllMocks())

it.each(['github', 'calendar'])(
  'publishes the replacement %s endpoint after a blocked forward',
  async (kind) => {
    let replacement = 0
    fake.expose.mockImplementation(async (port, _timeout, httpReady, rebind) => {
      expect(httpReady).toBe(true)
      replacement = await rebind(port)
      expect(replacement).not.toBe(port)
      await expect(globalThis.fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow()
      return fake.stop
    })
    const fixture =
      kind === 'github' ? await startFakeGithub() : await startCalendarProcess('sample')
    try {
      expect(new URL(fixture.origin).port).toBe(String(replacement))
      const path = kind === 'github' ? '/api/v3/repos/acme/widgets' : '/secret/a1b2c3.ics'
      expect(
        (
          await globalThis.fetch(fixture.origin + path, {
            headers: { 'User-Agent': 'sample-client' },
          })
        ).status
      ).toBe(200)
      if ('drainRequests' in fixture)
        expect(await fixture.drainRequests()).toContain('GET /api/v3/repos/acme/widgets')
    } finally {
      await fixture.stop()
    }
    expect(fake.stop).toHaveBeenCalledOnce()
  }
)

it('rebinds either redirect listener and keeps redirects pointed at the current sink', async () => {
  const child = spawn(process.execPath, [join(__dirname, '../e2e/helpers/redirectServer.mjs')], {
    stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
  })
  try {
    const ports = await new Promise<number[]>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Redirect fixture did not start')), 5000)
      let output = ''
      child.stdout!.on('data', (chunk) => {
        output += chunk
        const match = /listening (\d+) (\d+)/.exec(output)
        if (match) {
          clearTimeout(timer)
          resolve([Number(match[1]), Number(match[2])])
        }
      })
    })
    const originPort = await rebindFixtureProcess(child, ports[0])
    const sinkPort = await rebindFixtureProcess(child, ports[1])
    expect(originPort).not.toBe(ports[0])
    expect(sinkPort).not.toBe(ports[1])
    const response = await globalThis.fetch(`http://127.0.0.1:${originPort}/other-origin`, {
      redirect: 'manual',
    })
    expect(response.headers.get('location')).toBe(`http://127.0.0.1:${sinkPort}/landed`)
    expect((await globalThis.fetch(response.headers.get('location')!)).status).toBe(200)
  } finally {
    await stopFixtureProcess(child)
  }
})
