/**
 * Where voice input gets its model and its key.
 *
 * The key is the one OpenRouter key, kept in the keychain under a fixed name so voice and
 * image generation can share it: a person with an OpenRouter account should not have to paste
 * the same key twice.
 */
import { getLanguage } from 'obsidian'
import { localSpeechLanguage } from '@/audio/local/models'
import { keyFor } from '@/secrets/destinations'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_TRANSCRIPTION, speechEndpoint, type TranscribeOptions } from './transcription'
import type { VoiceSettings } from './types'

export type { VoiceSettings }

/** Where a key typed for the speech server is kept. */
export const SPEECH_KEY_ID = 'abele-speech-server'

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  kind: 'chat',
  modelId: DEFAULT_TRANSCRIPTION.modelId,
  endpoint: '',
  apiKeyId: '',
  language: '',
}

export const voiceSettings = (): VoiceSettings => ({
  ...DEFAULT_VOICE_SETTINGS,
  ...(AbeleConfig.getInstance().ai.voice ?? {}),
})

/** The keychain name a key is read from, given what the settings say. */
export const voiceKeyId = (settings: VoiceSettings = voiceSettings()): string =>
  settings.apiKeyId || DEFAULT_TRANSCRIPTION.apiKeyId

export function transcriptionOptions(): TranscribeOptions {
  const settings = voiceSettings()

  if (settings.kind === 'local') {
    return {
      kind: 'local',
      apiKey: '',
      modelId: '',
      language: localSpeechLanguage(settings.localLanguage || settings.language, getLanguage()),
    }
  }

  if (settings.kind === 'speech') {
    const endpoint = speechEndpoint(settings.speechEndpoint) ?? ''
    return {
      kind: 'speech',
      endpoint,
      apiKey: endpoint
        ? keyFor(settings.speechApiKeyId ?? '', endpoint, AbeleConfig.getInstance())
        : '',
      modelId: settings.speechModelId?.trim() ?? '',
      language: settings.speechLanguage?.trim() || undefined,
    }
  }

  return {
    apiKey: keyFor(
      voiceKeyId(settings),
      settings.endpoint || DEFAULT_TRANSCRIPTION.endpoint,
      AbeleConfig.getInstance()
    ),
    modelId: settings.modelId || DEFAULT_TRANSCRIPTION.modelId,
    clientName: settings.clientName,
    endpoint: settings.endpoint || DEFAULT_TRANSCRIPTION.endpoint,
    language: settings.language || undefined,
  }
}
