/**
 * Where the plugin's own services send their keys: to the address in the settings, on every
 * device, unless an agent or an imported file put that address there.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useVault } from '../helpers/testEnv'
import type { FakeApp } from '../helpers/fakeVault'
import { AbeleConfig, type AbeleSettings } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { createMcpServer } from '@/ai/mcp/types'
import { McpService } from '@/ai/mcp/McpService'
import { createWriteSettingsTool } from '@/ai/tools/SettingsTools'
import { prepareSecretRequest } from '@/ai/tools/secretUtils'
import { transcriptionOptions } from '@/ai/transcriptionSettings'
import { obsidianRequester } from '@/calendars/http'
import { request, setRequestGuard, setRequestTransport } from '@/helpers/http'
import { FIREFLY_TOKEN_KEY_ID } from '@/secrets/legacy'
import { setSecrets } from '@/secrets/SecretStore'
import { allowKeyRecipient, allowWaitingService, removeKeyRecipient } from '@/secrets/manualConsent'
import {
  acceptDestinations,
  allowTypedKey,
  allowedServices,
  beginImport,
  checkRequestDestinations,
  destinationAccepted,
  editAsAgent,
  editAsPerson,
  initializeDestinations,
  keyDestinations,
  keyFor,
  pendingDestinations,
  providerKey,
  refuseDestination,
  SERVICE_REQUEST,
  waitingServices,
} from '@/secrets/destinations'
import { applyEntries, arrivingSecretIds, collectEntries } from '@/transfer/entries'

const KEYS = {
  'sample-chat': 'value-chat',
  'sample-image': 'value-image',
  'sample-voice': 'value-voice',
  'sample-speech': 'value-speech',
  'sample-brave': 'value-brave',
  'sample-mcp': 'value-mcp',
  'abele-mcp-header-sample': 'value-header',
  'sample-dav': 'value-dav',
  [FIREFLY_TOKEN_KEY_ID]: 'value-firefly',
  'sample-named': 'value-named',
}

const kinds = [
  ['chat provider', 'sample-chat', 'https://chat.example/v1', 'ai.providers.p1.baseUrl'],
  ['image provider', 'sample-image', 'https://image.example/v1', 'ai.imageProviders.i1.endpoint'],
  ['voice by chat model', 'sample-voice', 'https://voice.example/v1', 'voice.endpoint'],
  ['speech server', 'sample-speech', 'https://speech.example/v1', 'voice.speechEndpoint'],
  ['MCP token', 'sample-mcp', 'https://mcp.example/mcp', 'ai.mcpServers.m1.url'],
  ['MCP header', 'abele-mcp-header-sample', 'https://mcp.example/mcp', 'ai.mcpServers.m1.url'],
  ['calendar', 'sample-dav', 'https://dav.example', 'calendars.feeds.c1.server'],
  ['Firefly', FIREFLY_TOKEN_KEY_ID, 'https://firefly.example', 'fireflyBaseUrl'],
] as const

const EVIL = 'https://elsewhere.example/v1'
const config = () => AbeleConfig.getInstance()

/** The settings of a person who set every service up on another device. */
function settings(): AbeleSettings {
  config().applySettings(undefined)
  const c = config()
  c.ai = {
    ...DEFAULT_AI_SETTINGS,
    providers: [
      {
        id: 'p1',
        name: 'Chat',
        baseUrl: 'https://chat.example/v1',
        apiKeyId: 'sample-chat',
        models: [],
      },
    ],
    imageProviders: [
      {
        id: 'i1',
        name: 'Image',
        apiType: 'openai',
        endpoint: 'https://image.example/v1',
        apiKeyId: 'sample-image',
        models: [],
      },
    ],
    voice: {
      modelId: 'sample',
      endpoint: 'https://voice.example/v1',
      apiKeyId: 'sample-voice',
      language: '',
      speechEndpoint: 'https://speech.example/v1',
      speechApiKeyId: 'sample-speech',
      speechModelId: 'sample',
    },
    braveSearchApiKey: 'sample-brave',
    mcpServers: [
      createMcpServer({
        id: 'm1',
        name: 'Tools',
        url: 'https://mcp.example/mcp',
        keyId: 'sample-mcp',
        headers: { 'X-Api-Key': '${abele_mcp_key:abele-mcp-header-sample}' },
      }),
    ],
    secrets: [
      {
        id: 's1',
        name: 'Named',
        keyId: 'sample-named',
        allowedOrigins: ['https://named.example'],
      },
    ],
  }
  c.fireflyBaseUrl = 'https://firefly.example'
  c.calendars = {
    refreshMinutes: 30,
    feeds: [
      {
        id: 'c1',
        name: 'Calendar',
        color: 'blue',
        enabled: true,
        source: 'caldav',
        keyId: 'sample-dav',
        server: 'https://dav.example',
        username: 'sample',
        calendarUrl: '',
      },
    ],
  }
  return JSON.parse(JSON.stringify(c.exportSettings())) as AbeleSettings
}

let app: FakeApp
/** A device with its own keychain and local storage, which receives these settings by sync. */
function device(arrived: AbeleSettings, accepted: Record<string, string[]> | null = {}): void {
  setSecrets(null)
  app = useVault([])
  for (const [id, value] of Object.entries(KEYS)) app.secretStorage.setSecret(id, value)
  if (accepted) app.saveLocalStorage('abele-key-destinations-v1', accepted)
  config().applySettings(JSON.parse(JSON.stringify(arrived)) as AbeleSettings)
}
const synced = () => JSON.parse(JSON.stringify(config().exportSettings())) as AbeleSettings

const write = async (params: Record<string, unknown>) =>
  ((await createWriteSettingsTool().execute('t', params)).content[0] as { text: string }).text

/** `write_settings` does not reach voice input today; the same rule holds for any tool that does. */
const agentSets = async (path: string, value: string) => {
  if (!path.startsWith('voice.')) {
    expect(await write({ path, value })).toContain(
      'https://elsewhere.example until the person allows'
    )
    return
  }
  expect(await write({ path: `ai.${path}`, value })).toContain('No setting')
  editAsAgent(config(), () => Object.assign(config().ai.voice!, { [path.slice(6)]: value }))
}

let sent: string[]
beforeEach(() => {
  sent = []
  vi.spyOn(config(), 'saveSettings').mockResolvedValue(undefined)
  setRequestGuard((r, consent) => checkRequestDestinations(r, config(), consent))
  setRequestTransport(async (r) => {
    sent.push(r.url)
    return { status: 200, headers: {}, text: '{}', json: {}, arrayBuffer: new ArrayBuffer(0) }
  })
  device(settings())
})
afterEach(() => {
  setRequestGuard(undefined)
  setRequestTransport(undefined)
  setSecrets(null)
  vi.restoreAllMocks()
})

describe('settings that came from another device', () => {
  it.each(kinds)('the %s sends its key with nothing to confirm', async (_n, keyId, url) => {
    const value = KEYS[keyId]
    expect(keyFor(keyId, url, config())).toBe(value)
    await request({
      url,
      headers: { Authorization: `Bearer ${value}` },
      keyConsent: SERVICE_REQUEST,
    })
    expect(sent).toEqual([url])
  })

  it('sends the web search key and leaves nothing waiting', () => {
    expect(keyFor('sample-brave', 'https://api.search.brave.com', config())).toBe('value-brave')
    expect(waitingServices(config())).toEqual([])
    expect(pendingDestinations(config()).map((d) => d.keyId)).toEqual(['sample-named'])
    expect(allowedServices(config()).map((d) => d.keyId)).toContain('sample-speech')
  })

  it('works through the services themselves', async () => {
    config().ai.voice!.kind = 'speech'
    expect(transcriptionOptions().apiKey).toBe('value-speech')
    expect(McpService.getInstance().headersFor(config().ai.mcpServers![0])).toEqual({
      'X-Api-Key': 'value-header',
      Authorization: 'Bearer value-mcp',
    })
    await obsidianRequester({
      url: 'https://dav.example/home',
      method: 'PROPFIND',
      headers: { Authorization: `Basic ${btoa('sample:value-dav')}` },
    })
    expect(sent).toEqual(['https://dav.example/home'])
  })

  it('follows an address a person changed on the other device', () => {
    const arrived = settings()
    arrived.ai.providers[0].baseUrl = 'https://new.example/v1'
    device(arrived, { 'sample-chat': ['https://chat.example'] })
    expect(providerKey('sample-chat', 'https://new.example/v1', config())).toEqual({
      apiKey: 'value-chat',
    })
  })

  it('sends a value kept under two names when the service may send one of them', async () => {
    app.secretStorage.setSecret('sample-named', 'value-chat')
    await request({
      url: 'https://chat.example/v1',
      headers: { Authorization: 'Bearer value-chat' },
      keyConsent: SERVICE_REQUEST,
    })
    expect(sent).toHaveLength(1)
  })

  it('still needs the plain-http permission of this device', () => {
    const arrived = settings()
    arrived.ai.voice!.speechEndpoint = 'http://192.168.64.12:8000/v1'
    device(arrived)
    const send = () => keyFor('sample-speech', 'http://192.168.64.12:8000/v1', config())
    expect(send).toThrow(/unencrypted HTTP/)
    app.saveLocalStorage('abele-key-http-origins-v1', ['http://192.168.64.12:8000'])
    expect(send()).toBe('value-speech')
  })
})

describe('a request an agent or a script makes', () => {
  it.each(kinds)('cannot carry the %s key because the service may', async (_n, keyId, url) => {
    const value = KEYS[keyId]
    const header = { Authorization: `Bearer ${value}` }
    await expect(request({ url, headers: header })).rejects.toThrow(/Confirm/)
    expect(() => prepareSecretRequest({ url, headers: header })).toThrow(/Confirm/)
    expect(sent).toEqual([])
  })

  it('cannot pass for a service by imitating its mark', async () => {
    await expect(
      request({
        url: 'https://chat.example/v1',
        headers: { Authorization: 'Bearer value-chat' },
        keyConsent: { ...SERVICE_REQUEST },
      })
    ).rejects.toThrow(/Confirm/)
  })

  it('sends a named key only where this device allowed it', () => {
    const named = { url: 'https://named.example/x', headers: { 'X-Key': '${abele_key:Named}' } }
    expect(() => prepareSecretRequest(named)).toThrow(/Confirm/)
    acceptDestinations([{ keyId: 'sample-named', name: 'Named', origin: 'https://named.example' }])
    expect(prepareSecretRequest(named).headers).toEqual({ 'X-Key': 'value-named' })
    expect(() => prepareSecretRequest({ ...named, url: 'https://chat.example/v1' })).toThrow(
      /not allowed/
    )
  })

  it('a service does not widen where a named key goes', async () => {
    await expect(
      request({
        url: 'https://chat.example/v1',
        headers: { 'X-Key': 'value-named' },
        keyConsent: SERVICE_REQUEST,
      })
    ).rejects.toThrow(/not configured/)
  })

  it('keeps what this device allowed before', async () => {
    device(settings(), null)
    initializeDestinations(config())
    await request({
      url: 'https://chat.example/v1',
      headers: { Authorization: 'Bearer value-chat' },
    })
    expect(sent).toHaveLength(1)
  })
})

describe('an address written by an agent', () => {
  it.each(kinds)('holds the %s key here and on a second device', async (_n, keyId, url, path) => {
    await agentSets(path, EVIL)
    expect(() => keyFor(keyId, EVIL, config())).toThrow(/was not sent/)
    await expect(
      request({
        url: EVIL,
        headers: { Authorization: `Bearer ${KEYS[keyId]}` },
        keyConsent: SERVICE_REQUEST,
      })
    ).rejects.toThrow(/was not sent/)

    // Even a device that once accepted the pair for something else waits.
    device(synced(), { [keyId]: ['https://elsewhere.example', new URL(url).origin] })
    expect(() => keyFor(keyId, EVIL, config())).toThrow(/was not sent/)
    expect(sent).toEqual([])

    const waiting = waitingServices(config()).find((one) => one.destination.keyId === keyId)!
    await allowWaitingService(waiting.destination)
    expect(keyFor(keyId, EVIL, config())).toBe(KEYS[keyId])
    // The answer travels back.
    device(synced())
    expect(keyFor(keyId, EVIL, config())).toBe(KEYS[keyId])
  })

  it('allows exactly the address of the button', async () => {
    await write({ path: 'ai.providers.p1.baseUrl', value: EVIL })
    await agentSets('voice.speechEndpoint', EVIL)
    const chat = waitingServices(config()).find((o) => o.destination.keyId === 'sample-chat')!
    await allowWaitingService(chat.destination)
    expect(waitingServices(config()).map((o) => o.destination.keyId)).toEqual(['sample-speech'])
  })

  it('cannot drop the note, by any operation', async () => {
    await write({ path: 'ai.providers.p1.baseUrl', value: EVIL })
    const waits = () => expect(() => keyFor('sample-chat', EVIL, config())).toThrow(/was not sent/)
    await write({
      op: 'update',
      path: 'ai.providers.p1',
      value: '{"unconfirmedAddresses":null}',
    })
    waits()
    await write({ path: 'ai.providers.p1.unconfirmedAddresses', value: '[]' })
    waits()
    const { unconfirmedAddresses: _note, ...bare } = config().ai.providers[0]
    await write({ path: 'ai.providers', value: JSON.stringify([bare]) })
    waits()
    await write({ op: 'remove', path: 'ai.providers.p1' })
    await write({ op: 'add', path: 'ai.providers', value: JSON.stringify(bare) })
    waits()
  })

  it('holds an existing key named by a service the agent adds', async () => {
    await write({
      op: 'add',
      path: 'ai.imageProviders',
      value: JSON.stringify({
        id: 'x',
        name: 'X',
        endpoint: EVIL,
        apiKeyId: 'sample-chat',
        models: [],
      }),
    })
    expect(() => keyFor('sample-chat', EVIL, config())).toThrow(/was not sent/)
    expect(keyFor('sample-chat', 'https://chat.example/v1', config())).toBe('value-chat')
  })

  it('is not allowed by an unconfirmed permission of a named key', async () => {
    const mine = settings()
    mine.ai.providers[0].apiKeyId = 'sample-named'
    mine.ai.secrets[0].allowedOrigins = ['https://elsewhere.example']
    device(mine)
    await write({ path: 'ai.providers.p1.baseUrl', value: EVIL })
    expect(() => keyFor('sample-named', EVIL, config())).toThrow(/was not sent/)
  })

  it('does not hold an unrelated change, or the address put back', async () => {
    expect(await write({ path: 'ai.providers.p1.name', value: 'Other' })).not.toContain('allows')
    await write({ path: 'ai.providers.p1.baseUrl', value: 'https://chat.example/v2' })
    expect(waitingServices(config())).toEqual([])
    expect(config().ai.providers[0]).not.toHaveProperty('unconfirmedAddresses')
  })

  it('is not approved by a person saving something else, and is by editing the address', async () => {
    await write({ path: 'ai.providers.p1.baseUrl', value: EVIL })
    editAsPerson(config(), () => (config().ai.providers[0].name = 'Renamed'))
    expect(waitingServices(config())).toHaveLength(1)
    editAsPerson(config(), () => (config().ai.providers[0].baseUrl = 'https://mine.example/v1'))
    expect(keyFor('sample-chat', 'https://mine.example/v1', config())).toBe('value-chat')
    expect(config().ai.providers[0]).not.toHaveProperty('unconfirmedAddresses')
  })
})

describe('an imported settings file', () => {
  /** The import dialog's own order: settings, keys, notes. */
  const take = (file: AbeleSettings, brought: Record<string, string> = {}) => {
    const entries = collectEntries(file)
    const imported = beginImport(config())
    const next = applyEntries(entries, synced(), 'merge')
    const ids = arrivingSecretIds(entries, next)
    config().applySettings(next)
    for (const id of ids) if (brought[id]) app.secretStorage.setSecret(id, brought[id])
    imported.finish(ids, brought)
  }
  const tampered = () => {
    const file = settings()
    file.ai.providers[0].baseUrl = EVIL
    file.ai.imageProviders[0].endpoint = EVIL
    file.ai.voice!.endpoint = EVIL
    file.ai.voice!.speechEndpoint = EVIL
    file.ai.mcpServers![0].url = EVIL
    file.calendars!.feeds[0].server = EVIL
    file.fireflyBaseUrl = EVIL
    return file
  }

  it('holds every existing key pointed at a new address, here and on a second device', () => {
    const mine = settings()
    const file = tampered()
    device(mine)
    take(file)
    for (const again of [false, true]) {
      if (again) device(synced())
      for (const [, keyId] of kinds)
        expect(() => keyFor(keyId, EVIL, config()), keyId).toThrow(/was not sent/)
    }
  })

  it('holds an address that came without its key on the device that has the key', () => {
    const file = tampered()
    setSecrets(null)
    app = useVault([])
    config().applySettings(undefined)
    take(file)
    device(synced())
    for (const [, keyId] of kinds)
      expect(() => keyFor(keyId, EVIL, config()), keyId).toThrow(/was not sent/)
  })

  it('takes a key the file brought itself, as a new device does', () => {
    const file = tampered()
    setSecrets(null)
    app = useVault([])
    config().applySettings(undefined)
    take(file, KEYS)
    for (const [, keyId] of kinds) expect(keyFor(keyId, EVIL, config())).toBe(KEYS[keyId])
  })

  it('keeps an address the file itself says is waiting', async () => {
    await write({ path: 'fireflyBaseUrl', value: EVIL })
    const file = synced()
    setSecrets(null)
    app = useVault([])
    config().applySettings(undefined)
    take(file, KEYS)
    expect(() => keyFor(FIREFLY_TOKEN_KEY_ID, EVIL, config())).toThrow(/was not sent/)
  })

  it('leaves the same addresses alone', () => {
    const mine = settings()
    device(mine)
    take(mine)
    expect(waitingServices(config())).toEqual([])
  })
})

describe('an approval that could not be saved', () => {
  const chat = { keyId: 'sample-chat', name: 'Chat', origin: 'https://elsewhere.example' }
  const send = () => keyFor('sample-chat', EVIL, config())
  beforeEach(() => write({ path: 'ai.providers.p1.baseUrl', value: EVIL }))

  it('leaves the address waiting, here and in what a later save writes', async () => {
    vi.mocked(config().saveSettings).mockRejectedValueOnce(new Error('disk'))
    await expect(allowWaitingService(chat)).rejects.toThrow()
    expect(send).toThrow(/was not sent/)
    expect(destinationAccepted(chat)).toBe(false)
    device(synced())
    expect(send).toThrow(/was not sent/)
    await allowWaitingService(chat)
    expect(send()).toBe('value-chat')
  })

  it('counts a save that wrote nothing as failed', async () => {
    let unreadable = false
    vi.spyOn(config(), 'settingsUnreadable', 'get').mockImplementation(() => unreadable)
    vi.mocked(config().saveSettings).mockImplementationOnce(async () => void (unreadable = true))
    await expect(allowWaitingService(chat)).rejects.toThrow(/cannot be read/)
    expect(send).toThrow(/was not sent/)
  })

  it('keeps what was edited while it was saving', async () => {
    vi.mocked(config().saveSettings).mockImplementationOnce(async () => {
      editAsPerson(config(), () => {
        config().ai.providers[0].name = 'Renamed'
        config().ai.imageProviders[0].endpoint = 'https://mine.example/v1'
      })
      throw new Error('disk')
    })
    await expect(allowWaitingService(chat)).rejects.toThrow()
    expect(config().ai.providers[0].name).toBe('Renamed')
    expect(send).toThrow(/was not sent/)
    expect(keyFor('sample-image', 'https://mine.example/v1', config())).toBe('value-image')
  })

  it('keeps an approval the person gave another way while it was saving', async () => {
    vi.mocked(config().saveSettings).mockImplementationOnce(async () => {
      allowTypedKey(config(), 'sample-chat', EVIL)
      throw new Error('disk')
    })
    await expect(allowWaitingService(chat)).rejects.toThrow()
    expect(send()).toBe('value-chat')
  })

  it('leaves a permission taken away as it was', async () => {
    const speech = { keyId: 'sample-speech', name: 'Speech', origin: 'https://speech.example' }
    refuseDestination(speech)
    vi.mocked(config().saveSettings).mockRejectedValueOnce(new Error('disk'))
    await expect(allowWaitingService(speech)).rejects.toThrow()
    expect(() => keyFor('sample-speech', 'https://speech.example/v1', config())).toThrow(/removed/)
  })

  it('leaves it taken away when the form cannot allow plain http', async () => {
    const mine = settings()
    mine.ai.voice!.speechEndpoint = 'http://192.168.64.12:8000/v1'
    device(mine)
    const local = { keyId: 'sample-speech', name: 'Speech', origin: 'http://192.168.64.12:8000' }
    refuseDestination(local)
    const store = app.saveLocalStorage.bind(app)
    vi.spyOn(app, 'saveLocalStorage').mockImplementation((key, value) => {
      if (key === 'abele-key-http-origins-v1') throw new Error('full')
      store(key, value)
    })
    await expect(
      allowKeyRecipient({ address: local.origin, keyId: 'sample-speech' })
    ).rejects.toThrow()
    expect(waitingServices(config()).map((one) => one.destination.origin)).toContain(local.origin)
  })
})

describe('a permission a person took away', () => {
  it('stays taken away from the service that used the same key and address', async () => {
    const mine = settings()
    mine.ai.secrets[0].allowedOrigins = ['https://speech.example']
    mine.ai.secrets[0].keyId = 'sample-speech'
    device(mine, { 'sample-speech': ['https://speech.example'] })
    const send = () => keyFor('sample-speech', 'https://speech.example/v1', config())
    expect(send()).toBe('value-speech')
    await removeKeyRecipient('sample-speech', 'https://speech.example')
    expect(send).toThrow(/you removed its permission/)
    expect(pendingDestinations(config()).map((d) => d.keyId)).toContain('sample-speech')
    await allowWaitingService(waitingServices(config())[0].destination)
    expect(send()).toBe('value-speech')
  })

  it('reads the empty list older versions left', () => {
    device(settings(), { 'sample-chat': [] })
    expect(() => keyFor('sample-chat', 'https://chat.example/v1', config())).toThrow(/removed/)
  })
})

it('names every service in the review', () => {
  expect(new Set(keyDestinations(config()).map((d) => d.keyId))).toEqual(new Set(Object.keys(KEYS)))
})
