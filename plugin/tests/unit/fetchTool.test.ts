import { beforeEach, expect, it, vi } from 'vitest'
import { createFetchTool } from '@/ai/tools/FetchTool'
import { request } from '@/helpers/http'
import { toolWebPages } from '@/ai/toolWebPage'

vi.mock('@/helpers/http', () => ({ request: vi.fn(), DEFAULT_TIMEOUT_MS: 30_000 }))
vi.mock('@/services/AbeleConfig', () => ({
  AbeleConfig: {
    getInstance: () => ({ ai: { secrets: [{ keyId: 'sample-key', name: 'Sample' }] } }),
  },
}))
vi.mock('@/secrets/SecretStore', () => ({
  secrets: () => ({
    get: (id: string) => (id === 'sample-key' ? 'sample-private-token' : undefined),
  }),
}))
const { registerHttp, attachBackgroundHttp } = vi.hoisted(() => ({
  registerHttp: vi.fn(),
  attachBackgroundHttp: vi.fn(),
}))
vi.mock('@/automations/VaultBackgroundCommands', () => ({
  vaultBackgroundCommands: () => ({ registerHttp }),
  attachBackgroundHttp,
}))
vi.mock('@/ai/tools/secretUtils', () => ({
  fetchKeyParams: (_name: string, args: object) => args,
  snapshotSecretRequest: (input: object) => input,
  secretRequestInfo: () => ({ bindings: [] }),
  prepareSecretRequest: (input: object) => ({
    ...input,
    secretValues: JSON.stringify(input).includes('abele_key:token') ? ['sample-private-token'] : [],
  }),
  redactSecrets: (text: string, values: string[]) =>
    values.reduce((output, value) => output.replaceAll(value, '[saved key]'), text),
}))

beforeEach(() => vi.resetAllMocks())

it('attaches a safe page destination and its title to the built-in result', async () => {
  vi.mocked(request).mockResolvedValue({
    status: 200,
    headers: {},
    text: '<title>Sample page</title>',
    json: null,
    arrayBuffer: new ArrayBuffer(0),
  })
  const tool = createFetchTool()
  const url = 'https://example.invalid/guide'
  const result = await tool.execute('sample', { url })
  expect(toolWebPages.get(result)).toEqual({ url, title: 'Sample page' })
  const sensitive = await tool.execute('sample', { url: url + '?token=sample' })
  expect(toolWebPages.get(sensitive)).toBeUndefined()
  const fragment = await tool.execute('sample', { url: url + '#token=sample' })
  expect(toolWebPages.get(fragment)).toBeUndefined()
})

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

it('redacts a key that crosses the foreground result truncation boundary', async () => {
  vi.mocked(request).mockResolvedValue({
    status: 200,
    headers: {},
    text: 'x'.repeat(100 * 1024 - 6) + 'sample-private-token',
    json: null,
    arrayBuffer: new ArrayBuffer(0),
  })
  const result = await createFetchTool().execute('sample', {
    url: 'https://example.invalid/',
    headers: { Authorization: 'Bearer ${abele_key:token}' },
  })
  expect(result.content[0]?.text.slice(-50)).not.toContain('sample')
})

it('keeps expanded keys out of a background task label and replay template', async () => {
  registerHttp.mockResolvedValue(true)
  const session = {
    branchLeafId: 'branch',
    delegationParentId: 'chat',
    currentChatFile: { value: { path: 'Sample.abchat' } },
    getToolMode: () => 'auto',
    ownsBackgroundBranch: () => true,
    hasBackgroundRequestUrl: vi.fn((_id?: string, _value?: string) => false),
    ensureDelegationParentId: async () => 'chat',
    saveForRelease: async () => {},
  }
  const tool = createFetchTool()
  const context = { session } as unknown as Parameters<typeof tool.execute>[3]
  const url = 'https://sample-private-token.example.invalid/'
  session.hasBackgroundRequestUrl.mockImplementation(
    (_id?: string, value?: string) => value === url
  )
  await expect(
    tool.execute(
      'sample',
      {
        url,
        headers: { Authorization: 'Bearer ${abele_key:token}' },
        background: { purpose: 'Read shipment events', format: 'sse', resume: {} },
      },
      undefined,
      context
    )
  ).rejects.toThrow('without raw credentials')
  expect(registerHttp).not.toHaveBeenCalled()
  await expect(
    tool.execute(
      'sample',
      {
        url: 'https://example.invalid/bot/literal-token/events',
        background: { purpose: 'Read shipment events', format: 'sse', resume: {} },
      },
      undefined,
      context
    )
  ).rejects.toThrow('original URL in the saved tool call')
  expect(registerHttp).not.toHaveBeenCalled()
  await tool.execute(
    'sample',
    { url, background: { purpose: 'Read shipment events', format: 'sse' } },
    undefined,
    context
  )
  expect(JSON.stringify(registerHttp.mock.calls)).not.toContain('sample-private-token')
  expect(attachBackgroundHttp).toHaveBeenCalledOnce()
})

it.each([
  'https://example.invalid/v1/events?cursor=initial',
  'https://example.invalid/bot/${abele_key:token}/events',
  'https://example.invalid/v1/events?token=${abele_key:token}',
])('keeps the original transcript URL for replay: %s', async (url) => {
  registerHttp.mockResolvedValue(true)
  const tool = createFetchTool()
  const session = {
    isAutomaticTurn: true,
    branchLeafId: 'branch',
    delegationParentId: 'chat',
    currentChatFile: { value: { path: 'Sample.abchat' } },
    getToolMode: () => 'auto',
    ownsBackgroundBranch: () => true,
    hasBackgroundRequestUrl: (id: string, value: string) => id === 'sample' && value === url,
    ensureDelegationParentId: async () => 'chat',
    saveForRelease: async () => {},
  }
  const context = { session } as unknown as Parameters<typeof tool.execute>[3]
  await tool.execute(
    'sample',
    {
      url,
      background: { purpose: 'Read shipment events', format: 'sse', resume: {} },
    },
    undefined,
    context
  )
  expect(registerHttp.mock.calls[0]?.[3].http.resumable.request.url).toBe(url)
})
it.each([
  'https://example.invalid/v1/events?token=sample-private-token',
  'https://example.invalid/v1/events?token=sample%2Dprivate-token',
])('rejects a literal replay URL key: %s', async (url) => {
  registerHttp.mockResolvedValue(true)
  const tool = createFetchTool()
  const session = {
    branchLeafId: 'branch',
    delegationParentId: 'chat',
    currentChatFile: { value: { path: 'Sample.abchat' } },
    getToolMode: () => 'auto',
    ownsBackgroundBranch: () => true,
    hasBackgroundRequestUrl: (id: string, value: string) => id === 'sample' && value === url,
    ensureDelegationParentId: async () => 'chat',
    saveForRelease: async () => {},
  }
  const context = { session } as unknown as Parameters<typeof tool.execute>[3]
  await expect(
    tool.execute(
      'sample',
      {
        url,
        background: { purpose: 'Read shipment events', format: 'sse', resume: {} },
      },
      undefined,
      context
    )
  ).rejects.toThrow('without raw credentials')
  expect(registerHttp).not.toHaveBeenCalled()
})
