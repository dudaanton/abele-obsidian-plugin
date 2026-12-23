import { beforeEach, expect, it, vi } from 'vitest'
import { createFetchTool } from '@/ai/tools/FetchTool'
import { request } from '@/helpers/http'

vi.mock('@/helpers/http', () => ({ request: vi.fn(), DEFAULT_TIMEOUT_MS: 30_000 }))
vi.mock('@/services/AbeleConfig', () => ({ AbeleConfig: { getInstance: () => ({}) } }))
vi.mock('@/automations/VaultBackgroundCommands', () => ({}))
vi.mock('@/ai/tools/secretUtils', () => ({
  snapshotSecretRequest: (input: object) => input,
  prepareSecretRequest: (input: object) => ({ ...input, secretValues: [] }),
  redactSecrets: (text: string) => text,
}))

beforeEach(() => vi.resetAllMocks())

it('passes an explicitly bounded foreground deadline to the transport', async () => {
  vi.mocked(request).mockResolvedValue({
    status: 200,
    headers: {},
    text: 'sample',
    json: null,
    arrayBuffer: new ArrayBuffer(0),
  })
  const tool = createFetchTool()
  await tool.execute('sample', { url: 'https://example.invalid/', timeout_ms: 60_000 })
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 60_000 }))
  await expect(
    tool.execute('sample', { url: 'https://example.invalid/', timeout_ms: 120_001 })
  ).rejects.toThrow('120000')
})

it('points foreground timeouts to background mode', async () => {
  vi.mocked(request).mockRejectedValue(new Error('Request timed out after 30s'))
  await expect(
    createFetchTool().execute('sample', { url: 'https://example.invalid/' })
  ).rejects.toThrow(/timed out.*background/i)
})
