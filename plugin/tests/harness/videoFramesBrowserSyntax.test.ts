import { expect, it, vi } from 'vitest'
import { frameProbe } from '../fixtures/video/frameProbe'

it('emits a self-contained browser script for desktop and phone', () => {
  const script = frameProbe('AQID', 'sample-clip.mp4')
  expect(() => new Function(script)).not.toThrow()
  expect(script).toContain('T.OpenAIClient.prototype.stream = stream')
})

it('reaches the context factory through the exposed test API and cleans up on failure', async () => {
  const buildScriptContext = vi.fn(() => {
    throw new Error('Sample context reached')
  })
  const file = { path: 'sample-clip.mp4' }
  const vault = {
    createBinary: vi.fn().mockResolvedValue(file),
    getFiles: () => [file],
    delete: vi.fn().mockResolvedValue(undefined),
  }
  const registry = {}
  class Client {
    stream() {}
  }
  const window = {
    __abeleTest: {
      AgentRegistry: { getInstance: () => registry },
      OpenAIClient: Client,
      networkSecurity: { buildScriptContext },
    },
  }
  const stream = Client.prototype.stream
  const run = new Function('window', 'app', `return ${frameProbe('AQID', file.path)}`)
  await expect(run(window, { vault })).rejects.toThrow('Sample context reached')
  expect(buildScriptContext).toHaveBeenCalledOnce()
  expect(vault.delete).toHaveBeenCalledWith(file, true)
  expect(Client.prototype.stream).toBe(stream)
  expect(registry).toEqual({})
})
