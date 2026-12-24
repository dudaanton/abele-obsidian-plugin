/**
 * Where voice input is set up.
 *
 * The two models are on the list because of where they run and what they cost, and that is
 * the sort of thing a person needs told rather than looked up — so the note travels with the
 * choice. The key is deliberately the one OpenRouter key, shared with image generation.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import GeneralSettings from '@/components/settings/ai/GeneralSettings.vue'
import Input from '@/components/obsidian/Input.vue'
import Dropdown from '@/components/obsidian/Dropdown.vue'
import SecretField from '@/components/settings/SecretField.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type AiSettings } from '@/ai/types'
import { TRANSCRIPTION_MODELS, DEFAULT_TRANSCRIPTION } from '@/ai/transcription'
import { transcriptionOptions, voiceSettings } from '@/ai/transcriptionSettings'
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

it('offers the selected key when only the voice settings and secret were transferred', async () => {
  const id = 'sample-transferred-key'
  app.secretStorage.setSecret(id, 'sample-value')
  AbeleConfig.getInstance().ai.voice = {
    ...voiceSettings(),
    kind: 'speech',
    speechApiKeyId: id,
  }
  const wrapper = open()
  const picker = wrapper
    .findAllComponents(Dropdown)
    .find((field) => field.props('modelValue') === id)
  expect(picker?.props('options')).toContainEqual({ value: id, display: id })
  await picker?.vm.$emit('update:model-value', '')
  expect(voiceSettings().speechApiKeyId).toBe('')
})
