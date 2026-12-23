import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useVault } from '../helpers/testEnv'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { initializeDestinations } from '@/secrets/destinations'
import {
  prepareSecretRequest,
  allowSecretOrigin,
  secretRequestInfo,
  needsSecretApproval,
  canSendSavedKeyOnce,
  validateSecretBindings,
} from '@/ai/tools/secretUtils'
import { ChatSession } from '@/ai/ChatSession'
import { createMcpServer } from '@/ai/mcp/types'
import { ChatService } from '@/ai/ChatService'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'

beforeEach(() => {
  const app = useVault([])
  app.secretStorage.setSecret('sample-key', 'sample-secret-value')
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    secrets: [{ name: 'sample', keyId: 'sample-key' }],
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue()
  initializeDestinations(AbeleConfig.getInstance())
})
destroyChatsAfterEach()
const req = {
  url: 'https://api.sample.example/data',
  headers: { 'X-Custom': '${abele_key:sample}' },
}

describe('saved-key request destinations', () => {
  it('offers one-send consent for a one-shot background fetch only', () => {
    expect(canSendSavedKeyOnce('fetch', { background: { format: 'sse' } })).toBe(true)
    expect(canSendSavedKeyOnce('fetch', { background: { format: 'sse', resume: {} } })).toBe(false)
    expect(canSendSavedKeyOnce('fetch', { background: { format: 'poll' } })).toBe(false)
    expect(canSendSavedKeyOnce('fetch', {})).toBe(false)
  })

  it('holds a replay template when a key is rebound, even at the same origin', async () => {
    const config = AbeleConfig.getInstance()
    await allowSecretOrigin('sample', req.url)
    const { bindings } = secretRequestInfo(req)
    expect(() => validateSecretBindings(req, bindings)).not.toThrow()
    config.ai.secrets = [{ ...config.ai.secrets[0], keyId: 'rotated-sample-key' }]
    expect(() => validateSecretBindings(req, bindings)).toThrow('binding changed')
  })
  it('does not count a placeholder in a field that the download will ignore', async () => {
    const session = new ChatSession(ChatService.getInstance(), 'sample-download')
    session.toolModes.value = { download_image: 'ask', download_file: 'ask' }
    await allowSecretOrigin('sample', req.url)
    expect(
      session.needsApproval('download_image', { url: req.url, body: '${abele_key:sample}' })
    ).toBe(true)
    expect(
      session.needsApproval('download_file', {
        url: req.url,
        basicAuth: { username: 'sample', password: 'synthetic', ignored: '${abele_key:sample}' },
      })
    ).toBe(true)
  })
  it('keeps keyed downloads in Ask mode for unattended runs', async () => {
    const run = new ChatSession(ChatService.getInstance(), 'sample-run', { kind: 'run' })
    run.toolModes.value = { download_image: 'ask', download_file: 'ask' }
    await allowSecretOrigin('sample', req.url)
    expect(run.needsApproval('download_image', req)).toBe(true)
    expect(run.needsApproval('download_file', req)).toBe(true)
  })
  it.each(['download_image', 'download_file'])(
    'uses confirmed recipient consent for a keyed %s in ask mode',
    async (tool) => {
      const session = new ChatSession(ChatService.getInstance(), 'sample-download')
      session.toolModes.value = { [tool]: 'ask' }
      expect(session.needsApproval(tool, req)).toBe(true)
      await allowSecretOrigin('sample', req.url)
      expect(session.needsApproval(tool, req)).toBe(false)
      expect(session.needsApproval(tool, { url: req.url })).toBe(true)
      expect(session.needsApproval(tool, { ...req, url: 'https://other.example/' })).toBe(true)
      session.toolModes.value = { [tool]: 'off' }
      expect(session.needsApproval(tool, req)).toBe(true)
    }
  )
  it('holds a named key until its allowed-address list includes the recipient', async () => {
    expect(() => prepareSecretRequest(req)).toThrow(/allowed|configured/i)
    await allowSecretOrigin('sample', req.url)
    const prepared = prepareSecretRequest(req)
    expect(prepared.headers['X-Custom']).toBe('sample-secret-value')
    expect(prepared.secretValues).toEqual(['sample-secret-value'])
    expect(() => prepareSecretRequest({ ...req, url: 'https://other.example/' })).toThrow()
  })
  it('cannot use a placeholder to choose the authority or reveal a key in the approval summary', () => {
    expect(() =>
      secretRequestInfo({ ...req, url: 'https://${abele_key:sample}.example/' })
    ).toThrow()
    expect(JSON.stringify(secretRequestInfo(req))).not.toContain('sample-secret-value')
  })
  it('still holds an allowed address that arrived from elsewhere', () => {
    AbeleConfig.getInstance().ai.secrets[0].allowedOrigins = ['https://api.sample.example']
    expect(() => prepareSecretRequest(req)).toThrow(/confirm|review/i)
    expect(needsSecretApproval('fetch', req)).toBe(true)
  })
  it.each(['fetch', 'download_image', 'download_file'])(
    'remembers an allowed origin for %s across paths, query strings and equivalent URLs',
    async (tool) => {
      await allowSecretOrigin('sample', 'https://API.SAMPLE.EXAMPLE:443/first')
      expect(
        needsSecretApproval(tool, { ...req, url: 'https://api.sample.example/next?q=2' })
      ).toBe(false)
      expect(needsSecretApproval(tool, { ...req, url: 'https://api.sample.example/' })).toBe(false)
      expect(
        needsSecretApproval(tool, { ...req, url: 'https://api.sample.example:8443/next' })
      ).toBe(true)
      expect(needsSecretApproval(tool, { ...req, url: 'https://other.example/next' })).toBe(true)
      AbeleConfig.getInstance().ai.secrets.push({ name: 'other', keyId: 'other-key' })
      const secondKey =
        tool === 'download_image'
          ? { headers: { ...req.headers, 'X-Other': '${abele_key:other}' } }
          : { body: '${abele_key:other}' }
      expect(needsSecretApproval(tool, { ...req, ...secondKey })).toBe(true)
    }
  )
  it('requires confirmation for an unapproved saved-key request, not ordinary local requests', () => {
    expect(needsSecretApproval('fetch', req)).toBe(true)
    expect(
      needsSecretApproval('download_file', { url: req.url, body: '${abele_key:sample}' })
    ).toBe(true)
    expect(needsSecretApproval('fetch', { url: 'http://localhost/api' })).toBe(false)
  })
  it('also asks when an MCP server substitutes a named key in its configured headers', async () => {
    AbeleConfig.getInstance().ai.mcpServers = [
      createMcpServer({
        name: 'Sample',
        url: req.url,
        headers: req.headers,
        tools: [{ name: 'read', description: '', inputSchema: {} }],
      }),
    ]
    expect(needsSecretApproval('mcp_sample_read', {})).toBe(true)
    await allowSecretOrigin('sample', req.url)
    expect(needsSecretApproval('mcp_sample_read', {})).toBe(false)
  })
  it('does not bypass approval for invalid recipients or unknown keys', () => {
    expect(needsSecretApproval('fetch', { ...req, url: 'not-a-url' })).toBe(true)
    expect(
      needsSecretApproval('fetch', { ...req, url: 'https://${abele_key:sample}.example' })
    ).toBe(true)
    expect(needsSecretApproval('fetch', { ...req, body: '${abele_key:missing}' })).toBe(true)
  })
  it('auto mode and interceptor policies cannot suppress an unconfirmed key question', async () => {
    const session = new ChatSession(ChatService.getInstance(), 'sample-session')
    session.permissionMode.value = 'allow-all'
    session.toolModes.value = { fetch: 'auto' }
    expect(session.needsApproval('fetch', req)).toBe(true)
    expect(session.needsApproval('fetch', { url: 'http://localhost/api' })).toBe(false)
    const internal = session as unknown as {
      policyFor(id: string, name: string, args: unknown): Promise<{ kind: string }>
      turnPolicy: { decide: () => Promise<{ kind: string }> }
    }
    vi.spyOn(internal.turnPolicy, 'decide').mockResolvedValue({ kind: 'approve' })
    expect(await internal.policyFor('sample-call', 'fetch', req)).toEqual({ kind: 'ask' })
    await allowSecretOrigin('sample', req.url)
    expect(session.needsApproval('fetch', req)).toBe(false)
    expect(await internal.policyFor('sample-next', 'fetch', req)).toEqual({ kind: 'approve' })
    session.toolModes.value = { fetch: 'ask' }
    expect(session.needsApproval('fetch', req)).toBe(true)
  })
})

it('only expands source-marked listener placeholders even with a second allowed key', async () => {
  const { scriptKeyPattern } = await import('@/ai/tools/secretUtils')
  await allowSecretOrigin('sample', req.url)
  const body = '${abele_key:sample}'
  const prepared = prepareSecretRequest({
    [scriptKeyPattern]: /[$][{]source:([^}]+)[}]/g,
    url: req.url,
    headers: { Authorization: 'Bearer ${source:sample}' },
    body,
  })
  expect(prepared.body).toBe(body)
  expect(prepared.headers.Authorization).toBe('Bearer sample-secret-value')
})

it('keeps copied placeholders literal through background fetch preparation', async () => {
  const { literalFetchBody, snapshotSecretRequest } = await import('@/ai/tools/secretUtils')
  const body = '${abele_key:unknown}'
  const request = snapshotSecretRequest({ [literalFetchBody]: true, url: req.url, body })
  expect(secretRequestInfo(request).names).toEqual([])
  expect(prepareSecretRequest(request).body).toBe(body)
})
