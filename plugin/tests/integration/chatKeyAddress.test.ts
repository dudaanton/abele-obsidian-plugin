/**
 * A chat whose provider's key waits for its address: the message stays, nothing is asked again
 * on its own, and one button in the error card allows exactly that address and goes on.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AiChat from '@/components/AiChat.vue'
import { ChatService } from '@/ai/ChatService'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import type { ChatSession } from '@/ai/ChatSession'
import { setSecrets } from '@/secrets/SecretStore'
import { unconfirmedDestinations } from '@/secrets/serviceAddresses'
import { useVault } from '../helpers/testEnv'

const held = (id: string) => ({
  id,
  name: `Provider ${id}`,
  baseUrl: `https://${id}.example/v1`,
  apiKeyId: `sample-${id}`,
  models: [
    { id: 'big', name: 'Big', contextWindow: 100_000, maxTokens: 10, supportsReasoning: false },
  ],
  unconfirmedAddresses: [{ keyId: `sample-${id}`, origin: `https://${id}.example` }],
})

let session: ChatSession
let fetched: ReturnType<typeof vi.fn>

beforeEach(() => {
  setSecrets(null)
  const app = useVault([])
  app.secretStorage.setSecret('sample-one', 'value-one')
  app.secretStorage.setSecret('sample-two', 'value-two')
  const config = AbeleConfig.getInstance()
  config.ai = { ...structuredClone(DEFAULT_AI_SETTINGS), providers: [held('one'), held('two')] }
  vi.spyOn(config, 'saveSettings').mockResolvedValue(undefined)
  const registry = AgentRegistry.getInstance()
  registry.setDefault(registry.create({ name: 'Sample', providerId: 'one', modelId: 'big' }).id)

  const chats = ChatService.getInstance()
  vi.spyOn(chats, 'ensureInitialized').mockImplementation(() => {})
  vi.spyOn(chats, 'getSystemPrompt').mockResolvedValue('')
  session = chats.getSession(chats.createTab())!
  vi.spyOn(session, 'save').mockResolvedValue(undefined)
  vi.spyOn(chats, 'activeSession', 'get').mockReturnValue({ value: session } as never)
  const summarizer = (session as unknown as { summarizer: Record<string, () => Promise<void>> })
    .summarizer
  vi.spyOn(summarizer, 'generateTitle').mockResolvedValue(undefined)
  vi.spyOn(summarizer, 'autoCompactIfNeeded').mockResolvedValue(undefined)

  fetched = vi.fn(
    async (_url: unknown, _init?: RequestInit) =>
      new Response(
        'data: {"choices":[{"delta":{"content":"Sample answer"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { 'content-type': 'text/event-stream' } }
      )
  )
  vi.stubGlobal('fetch', fetched)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  setSecrets(null)
})

it('keeps the message, allows exactly this address and gets the answer', async () => {
  const wrapper = mount(AiChat)
  try {
    await session.sendMessage('a sample question')
    await flushPromises()

    expect(fetched).not.toHaveBeenCalled()
    expect(session.retrying.value).toBeNull()
    expect(session.allMessages.value.map((m) => m.content)).toEqual(['a sample question'])
    expect(wrapper.get('.abele-ai-chat__error').text()).toContain('https://one.example')

    await wrapper.get('[data-testid="chat-allow-address"]').trigger('click')
    await vi.waitFor(() =>
      expect(session.allMessages.value.at(-1)).toMatchObject({
        role: 'assistant',
        content: 'Sample answer',
      })
    )

    expect(session.allMessages.value.map((m) => m.role)).toEqual(['user', 'assistant'])
    const [url, init] = fetched.mock.calls[0] as [string, RequestInit]
    expect(String(url)).toContain('https://one.example/v1')
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer value-one')
    // The other provider's address still waits.
    expect(unconfirmedDestinations(AbeleConfig.getInstance()).map((d) => d.origin)).toEqual([
      'https://two.example',
    ])
    expect(wrapper.find('[data-testid="chat-allow-address"]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('allows the key of the provider that failed, not of another with the same name and address', async () => {
  const config = AbeleConfig.getInstance()
  const same = (id: string) => ({
    ...held(id),
    name: 'Same name',
    baseUrl: 'https://shared.example/v1',
    unconfirmedAddresses: [{ keyId: `sample-${id}`, origin: 'https://shared.example' }],
  })
  config.ai = { ...config.ai, providers: [same('one'), same('two')] }
  const registry = AgentRegistry.getInstance()
  registry.update(session.agent.value!.id, { providerId: 'two' })
  const wrapper = mount(AiChat)
  try {
    await session.sendMessage('a sample question')
    await flushPromises()
    await wrapper.get('[data-testid="chat-allow-address"]').trigger('click')
    await vi.waitFor(() =>
      expect(session.allMessages.value.at(-1)).toMatchObject({ content: 'Sample answer' })
    )
    const [, init] = fetched.mock.calls[0] as [string, RequestInit]
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer value-two')
    expect(unconfirmedDestinations(config).map((d) => d.keyId)).toEqual(['sample-one'])
  } finally {
    wrapper.unmount()
  }
})

it('offers no button when a reopened chat cannot tell which of two keys failed', async () => {
  const config = AbeleConfig.getInstance()
  const one = held('one')
  config.ai = {
    ...config.ai,
    providers: [
      one,
      {
        ...one,
        id: 'two',
        apiKeyId: 'sample-two',
        unconfirmedAddresses: [{ keyId: 'sample-two', origin: 'https://one.example' }],
      },
    ],
  }
  const wrapper = mount(AiChat)
  try {
    await session.sendMessage('a sample question')
    // Only the text of a failure is kept in the chat file.
    session.errorPresentation.value = null
    await flushPromises()
    expect(wrapper.find('.abele-ai-chat__error').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-allow-address"]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

/** The permission is in memory at once; its save is what takes the time. */
const slowSave = () => {
  let saved!: () => void
  vi.mocked(AbeleConfig.getInstance().saveSettings).mockImplementation(
    () => new Promise<void>((resolve) => (saved = resolve))
  )
  return async () => {
    saved()
    await flushPromises()
  }
}

it('holds every other retry of the failure while the permission is being saved', async () => {
  const registry = AgentRegistry.getInstance()
  registry.update(session.agent.value!.id, { fallbackProviderId: 'two', fallbackModelId: 'big' })
  const wrapper = mount(AiChat)
  try {
    await session.sendMessage('a sample question')
    await flushPromises()
    const finish = slowSave()
    const retry = vi.spyOn(session, 'retryRequest')
    await wrapper.get('[data-testid="chat-allow-address"]').trigger('click')
    await flushPromises()

    const buttons = wrapper.findAll('.abele-ai-chat__error-actions button')
    expect(buttons).toHaveLength(2)
    for (const button of buttons) {
      expect(button.attributes('disabled')).toBeDefined()
      await button.trigger('click')
    }
    expect(retry).not.toHaveBeenCalled()

    await finish()
    await vi.waitFor(() =>
      expect(session.allMessages.value.at(-1)).toMatchObject({ content: 'Sample answer' })
    )
    expect(retry).toHaveBeenCalledOnce()
    expect(fetched).toHaveBeenCalledOnce()
  } finally {
    wrapper.unmount()
  }
})

it('does not go on once the failure it was allowed for is over', async () => {
  const wrapper = mount(AiChat)
  try {
    await session.sendMessage('a sample question')
    await flushPromises()
    const finish = slowSave()
    await wrapper.get('[data-testid="chat-allow-address"]').trigger('click')
    await flushPromises()

    // Asked again from elsewhere, and failed again in the very same words.
    const { error, errorPresentation } = session
    const [said, shown] = [error.value, errorPresentation.value]
    errorPresentation.value = null
    error.value = null
    errorPresentation.value = shown
    error.value = said
    const retry = vi.spyOn(session, 'retryRequest')
    await finish()

    expect(retry).not.toHaveBeenCalled()
    expect(fetched).not.toHaveBeenCalled()
    // The new failure can be retried as any other.
    const [button] = wrapper.findAll('.abele-ai-chat__error-actions button')
    expect(button.attributes('disabled')).toBeUndefined()
  } finally {
    wrapper.unmount()
  }
})
