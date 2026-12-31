/**
 * Where voice input is set up.
 *
 * The two models are on the list because of where they run and what they cost, and that is
 * the sort of thing a person needs told rather than looked up — so the note travels with the
 * choice. The key is deliberately the one OpenRouter key, shared with image generation.
 */
import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import GeneralSettings from '@/components/settings/ai/GeneralSettings.vue'
import Input from '@/components/obsidian/Input.vue'
import Icon from '@/components/obsidian/Icon.vue'
import Setting from '@/components/obsidian/Setting.vue'
import Dropdown from '@/components/obsidian/Dropdown.vue'
import SecretField from '@/components/settings/SecretField.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type AiSettings } from '@/ai/types'
import { transcribe, TRANSCRIPTION_MODELS, DEFAULT_TRANSCRIPTION } from '@/ai/transcription'
import {
  SPEECH_KEY_ID,
  transcriptionOptions,
  voiceSettings,
  type VoiceSettings,
} from '@/ai/transcriptionSettings'
import { setRequestTransport } from '@/helpers/http'
import {
  acceptDestinations,
  initializeDestinations,
  keyDestinations,
  editAsAgent,
  keyFor,
} from '@/secrets/destinations'
import { applyEntries, collectEntries } from '@/transfer/entries'
import { useVault } from '../helpers/testEnv'
import type { FakeApp } from '../helpers/fakeVault'

let app: FakeApp

const STUBS = { Search: true, Dropdown: true, Input: true, Checkbox: true }

// Voice input is on the agent settings' Models tab.
const open = () => mount(GeneralSettings, { props: { page: 'models' }, global: { stubs: STUBS } })

/** The dropdown whose options are the transcription models. */
const modelPicker = (wrapper: ReturnType<typeof open>) =>
  wrapper
    .findAllComponents(Dropdown)
    .find((d) =>
      (d.props('options') as { value: string }[]).some(
        (o) => o.value === TRANSCRIPTION_MODELS[0].id
      )
    )

beforeEach(() => {
  app = useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, enabled: true } as AiSettings
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
})

describe('the voice section', () => {
  it('carries the on-device choice and language through settings transfer', () => {
    const config = AbeleConfig.getInstance()
    config.ai.voice = { ...voiceSettings(), kind: 'local', localLanguage: 'uk' }
    const exported = { ai: config.ai } as ReturnType<typeof config.exportSettings>
    const entries = collectEntries(exported).filter(({ section }) => section === 'ai-voice')
    const restored = applyEntries(entries, {
      ...exported,
      ai: { ...exported.ai, voice: undefined },
    })
    expect(restored.ai?.voice).toMatchObject({ kind: 'local', localLanguage: 'uk' })
    expect(transcriptionOptions()).toMatchObject({ kind: 'local', language: 'uk', apiKey: '' })
  })

  it('is there once the agent is switched on', () => {
    expect(open().text()).toContain('Voice input')
  })

  it('offers both models, and a way in for one of your own', () => {
    const values = (modelPicker(open())?.props('options') as { value: string }[]).map(
      (o) => o.value
    )

    expect(values).toEqual([...TRANSCRIPTION_MODELS.map((m) => m.id), 'custom'])
  })

  it('says why each one is on the list rather than leaving the name to speak for itself', () => {
    expect(open().text()).toContain('European endpoint')
  })

  it('starts on the cheap one, which is the one that was chosen', () => {
    expect(modelPicker(open())?.props('modelValue')).toBe(DEFAULT_TRANSCRIPTION.modelId)
  })

  it('remembers the model that was picked', async () => {
    const wrapper = open()

    await modelPicker(wrapper)?.vm.$emit('update:model-value', TRANSCRIPTION_MODELS[1].id)

    expect(AbeleConfig.getInstance().ai.voice?.modelId).toBe(TRANSCRIPTION_MODELS[1].id)
    expect(AbeleConfig.getInstance().saveSettings).toHaveBeenCalled()
  })

  it('asks for a model id of your own only when that is what was chosen', async () => {
    const wrapper = open()
    expect(wrapper.text()).not.toContain('Model id')

    await modelPicker(wrapper)?.vm.$emit('update:model-value', 'custom')

    expect(wrapper.text()).toContain('Model id')
  })

  it('shows a model of your own as one of your own, not as an unknown', async () => {
    AbeleConfig.getInstance().ai = {
      ...DEFAULT_AI_SETTINGS,
      enabled: true,
      voice: { modelId: 'someone/else', endpoint: '', apiKeyId: '', language: '' },
    } as AiSettings

    expect(modelPicker(open())?.props('modelValue')).toBe('custom')
  })
})

describe('the key', () => {
  it('is the one OpenRouter key, so it is not asked for twice', () => {
    expect(voiceSettings().apiKeyId).toBe('')
    expect(DEFAULT_TRANSCRIPTION.apiKeyId).toBe('abele-openrouter')
  })

  it('goes into the keychain when it is entered', async () => {
    const wrapper = open()
    const field = wrapper
      .findAllComponents(SecretField)
      .find((f) => f.props('placeholder') === 'sk-or-...')!

    await field.vm.$emit('update:model-value', 'sk-or-secret')
    await field.vm.$emit('save')

    expect(app.secretStorage.getSecret('abele-openrouter')).toBe('sk-or-secret')
  })
})

it('opens the speech server fields without borrowing the chat connection', async () => {
  app.secretStorage.setSecret(DEFAULT_TRANSCRIPTION.apiKeyId, 'sample-chat-key')
  const wrapper = open()
  const picker = wrapper
    .findAllComponents(Dropdown)
    .find((dropdown) =>
      (dropdown.props('options') as { value: string }[]).some((option) => option.value === 'speech')
    )
  expect(picker?.props('options')).toEqual([
    { value: 'chat', display: 'Chat model' },
    { value: 'speech', display: 'Speech-to-text server' },
    { value: 'local', display: 'On this device' },
  ])
  expect(wrapper.text()).toContain('Dictate into chat or notes.')
  expect(wrapper.text()).toContain('Audio is sent to a chat model')
  expect(picker?.props('modelValue')).toBe('chat')
  await picker?.vm.$emit('update:model-value', 'speech')
  expect(wrapper.text()).toContain('usually ending in /v1')
  expect(wrapper.text()).toContain('/audio/transcriptions')
  expect(wrapper.text()).not.toContain('OpenRouter API key')
  expect(wrapper.text()).not.toContain('Audio is sent to a chat model')
  expect(voiceSettings().kind).toBe('speech')
  const address = wrapper
    .findAllComponents(Input)
    .find((field) => field.props('placeholder') === 'https://speech.example.com/v1')
  expect(address).toBeDefined()
  await address?.vm.$emit('commit', 'https://speech.example.com/v1')
  expect(transcriptionOptions()).toMatchObject({
    endpoint: 'https://speech.example.com/v1/audio/transcriptions',
    apiKey: '',
  })
})

describe('the speech server key', () => {
  const address = 'https://speech.example.com/v1'
  const endpoint = `${address}/audio/transcriptions`
  let screen: VueWrapper | undefined
  let sent: { url: string; headers?: Record<string, string> }[] = []

  const openForm = () =>
    (screen = mount(GeneralSettings, {
      props: { page: 'models' },
      global: { stubs: { Search: true, Dropdown: true, Checkbox: true } },
    }))
  const row = (name: string) =>
    screen!.findAllComponents(Setting).find((item) => item.props('name') === name)!
  const keyField = () => row('API key').findComponent(SecretField)
  const press = (tooltip: string) =>
    keyField()
      .findAllComponents(Icon)
      .find((icon) => icon.props('tooltip') === tooltip)!
      .trigger('click')
  const typeKey = async (value: string) => {
    await keyField().find('input').setValue(value)
    await press('Save key')
  }
  const typeAddress = async (value: string) => {
    const input = row('Server URL').find('input')
    await input.setValue(value)
    await input.trigger('change')
  }
  /** What arrives by sync or an import: written past the settings screen. */
  const arrive = async (voice: Partial<VoiceSettings>) => {
    const config = AbeleConfig.getInstance()
    config.editSettings(() => {
      config.ai = { ...config.ai, voice: { ...voiceSettings(), kind: 'speech', ...voice } }
    })
    config.version.value++
    await nextTick()
  }
  const dictate = () => transcribe(new Uint8Array([1, 2]), transcriptionOptions())

  beforeEach(() => {
    sent = []
    const config = AbeleConfig.getInstance()
    config.applySettings(undefined)
    config.ai.enabled = true
    // The approvals of a first start are recorded before anything here is typed.
    initializeDestinations(config)
    setRequestTransport(async ({ url, headers }) => {
      sent.push({ url, headers })
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        text: '{"text":"Sample transcript"}',
        arrayBuffer: new ArrayBuffer(0),
        json: undefined,
      }
    })
  })

  afterEach(() => {
    setRequestTransport(undefined)
    screen?.unmount()
    screen = undefined
  })

  it('is typed beside the address and goes out with the recording, in one place', async () => {
    const logged = (['log', 'debug', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {})
    )
    openForm()
    await screen!
      .findAllComponents(Dropdown)
      .find((field) => field.props('modelValue') === 'chat')!
      .vm.$emit('update:model-value', 'speech')
    await typeAddress(address)
    await row('Model id').find('input').setValue('sample-model')
    await typeKey('sample-speech-value')

    await expect(dictate()).resolves.toBe('Sample transcript')
    expect(sent).toEqual([
      {
        url: endpoint,
        headers: expect.objectContaining({ Authorization: 'Bearer sample-speech-value' }),
      },
    ])
    expect(app.secretStorage.getSecret(SPEECH_KEY_ID)).toBe('sample-speech-value')
    expect(JSON.stringify(AbeleConfig.getInstance().ai)).not.toContain('sample-speech-value')
    expect(keyField().find('input').element.value).toBe('')
    expect(screen!.text()).not.toContain('sample-speech-value')
    expect(JSON.stringify(logged.flatMap((spy) => spy.mock.calls))).not.toContain(
      'sample-speech-value'
    )
    logged.forEach((spy) => spy.mockRestore())
  })

  it('works when the key is typed before the address', async () => {
    await arrive({ speechModelId: 'sample-model' })
    openForm()
    await typeKey('sample-speech-value')
    await typeAddress(address)
    await dictate()
    expect(sent[0].headers?.Authorization).toBe('Bearer sample-speech-value')
  })

  it('is replaced and forgotten in place, and a server without a key gets none', async () => {
    await arrive({ speechModelId: 'sample-model' })
    openForm()
    await typeAddress(address)
    await dictate()
    await typeKey('sample-first-value')
    await typeKey('sample-second-value')
    await dictate()
    await press('Forget the key')
    await dictate()

    expect(sent.map(({ headers }) => headers?.Authorization)).toEqual([
      undefined,
      'Bearer sample-second-value',
      undefined,
    ])
    expect(app.secretStorage.getSecret(SPEECH_KEY_ID)).toBeFalsy()
    expect(voiceSettings().speechApiKeyId).toBe('')
  })

  describe('chosen from the saved keys in 2.21.0', () => {
    const saved = 'abele-secret-sample'
    beforeEach(async () => {
      app.secretStorage.setSecret(saved, 'sample-saved-value')
      const config = AbeleConfig.getInstance()
      config.ai.secrets = [{ id: 'sample', name: 'Sample saved key', keyId: saved }]
      await arrive({
        speechEndpoint: address,
        speechModelId: 'sample-model',
        speechApiKeyId: saved,
      })
      acceptDestinations(keyDestinations(config))
    })

    it('goes on working untouched and is shown as the key in use', async () => {
      await dictate()
      expect(sent[0].headers?.Authorization).toBe('Bearer sample-saved-value')
      openForm()
      expect(keyField().props('value')).toBe('sample-saved-value')
      await dictate()
      expect(voiceSettings().speechApiKeyId).toBe(saved)
      expect(sent[1].headers?.Authorization).toBe('Bearer sample-saved-value')
    })

    it.each(['replaced', 'forgotten'])(
      'is not lost to its other uses when %s here',
      async (way) => {
        openForm()
        if (way === 'replaced') await typeKey('sample-speech-value')
        else await press('Forget the key')
        await dictate()
        expect(sent[0].headers?.Authorization).toBe(
          way === 'replaced' ? 'Bearer sample-speech-value' : undefined
        )
        expect(app.secretStorage.getSecret(saved)).toBe('sample-saved-value')
        expect(AbeleConfig.getInstance().ai.secrets).toHaveLength(1)
      }
    )
  })

  it('follows an address changed on another device', async () => {
    await arrive({ speechModelId: 'sample-model' })
    openForm()
    await typeAddress(address)
    await typeKey('sample-speech-value')
    await arrive({ speechEndpoint: 'https://other.example.com/v1' })

    await dictate()
    expect(sent[0]).toMatchObject({
      url: 'https://other.example.com/v1/audio/transcriptions',
      headers: { Authorization: 'Bearer sample-speech-value' },
    })
    expect(screen!.text()).not.toContain('A key is waiting')
  })

  const written = async (speechEndpoint: string) => {
    const config = AbeleConfig.getInstance()
    editAsAgent(config, () => {
      config.ai = { ...config.ai, voice: { ...voiceSettings(), speechEndpoint } }
    })
    config.version.value++
    await nextTick()
  }

  it('does not follow an address an agent wrote until the row allows it', async () => {
    await arrive({ speechModelId: 'sample-model' })
    openForm()
    await typeAddress(address)
    await typeKey('sample-speech-value')
    await written('https://other.example.com/v1')
    // Saving something else on the same screen is no approval.
    await row('Model id').find('input').setValue('other-model')
    expect(() => transcriptionOptions()).toThrow(/https:\/\/other\.example\.com/)

    expect(row('A key is waiting').text()).toContain('https://other.example.com')
    await row('A key is waiting').find('button').trigger('click')
    await flushPromises()
    expect(screen!.text()).not.toContain('A key is waiting')
    await dictate()
    expect(sent[0].headers?.Authorization).toBe('Bearer sample-speech-value')
    // The screen's own copy of the settings does not bring the note back.
    await row('Model id').find('input').setValue('third-model')
    expect(transcriptionOptions().apiKey).toBe('sample-speech-value')
  })

  it('does not follow an address an agent wrote until its key is typed here', async () => {
    await arrive({ speechModelId: 'sample-model' })
    openForm()
    await typeAddress(address)
    await typeKey('sample-speech-value')
    await written('https://other.example.com/v1')

    expect(() => transcriptionOptions()).toThrow(/https:\/\/other\.example\.com/)
    expect(sent).toEqual([])

    await typeKey('sample-other-value')
    await dictate()
    expect(sent[0]).toMatchObject({
      url: 'https://other.example.com/v1/audio/transcriptions',
      headers: { Authorization: 'Bearer sample-other-value' },
    })
  })

  it('follows an address edited here, exactly as a model provider does', async () => {
    const config = AbeleConfig.getInstance()
    config.ai.providers = [
      { id: 'p', name: 'Sample', baseUrl: address, apiKeyId: 'abele-provider-p', models: [] },
    ]
    app.secretStorage.setSecret('abele-provider-p', 'sample-provider-value')
    await arrive({ speechModelId: 'sample-model' })
    openForm()
    await typeAddress(address)
    await typeKey('sample-speech-value')

    const next = 'https://next.example.com/v1'
    await typeAddress(next)
    await screen!
      .findAllComponents(Icon)
      .find((icon) => icon.props('tooltip') === 'Change this provider and its models')!
      .trigger('click')
    await screen!
      .findAllComponents(Input)
      .find((field) => field.props('placeholder') === 'https://api.openai.com/v1')!
      .vm.$emit('update:model-value', next)

    expect(keyFor('abele-provider-p', next, config)).toBe('sample-provider-value')
    expect(transcriptionOptions().apiKey).toBe('sample-speech-value')
  })

  it('shows the key in use when only the voice settings and secret were transferred', async () => {
    const id = 'sample-transferred-key'
    app.secretStorage.setSecret(id, 'sample-value')
    await arrive({ speechApiKeyId: id })
    openForm()
    expect(keyField().props('value')).toBe('sample-value')
    await press('Forget the key')
    expect(voiceSettings().speechApiKeyId).toBe('')
  })

  it('travels with the voice settings', async () => {
    await arrive({ speechModelId: 'sample-model' })
    openForm()
    await typeAddress(address)
    await typeKey('sample-speech-value')
    const entry = collectEntries(AbeleConfig.getInstance().exportSettings()).find(
      ({ section }) => section === 'ai-voice'
    )
    expect(entry?.secretIds).toContain(SPEECH_KEY_ID)
  })
})
