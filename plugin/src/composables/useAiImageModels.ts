import { computed, reactive, ref, watch, type Ref } from 'vue'
import { nanoid } from 'nanoid'
import { followEditedModel, followItem } from '@/ai/followModel'
import { t } from '@/i18n'
import type { AbeleConfig } from '@/services/AbeleConfig'
import { collectEntries } from '@/transfer/entries'
import { secrets as secretStore } from '@/secrets/SecretStore'
import { voiceKeyId, type VoiceSettings } from '@/ai/transcriptionSettings'
import type { ImageProvider, ImageModelConfig2 } from '@/ai/types'
import type { AskSettingsRemoval } from './useAiProviderModels'

interface ImageModelsOptions {
  config: AbeleConfig
  imageProviders: Ref<ImageProvider[]>
  defaultImageModel: Ref<string>
  voice: Ref<VoiceSettings>
  save: () => void
  /** Saves, and allows the address the key was typed beside. */
  saveTypedKey: (keyId: string, address: string) => void
  askRemoval: AskSettingsRemoval
}

export function useAiImageModels(options: ImageModelsOptions) {
  const { config, imageProviders, defaultImageModel, voice, save, saveTypedKey, askRemoval } =
    options
  /** A key as it is being typed, by provider; empty again once it is stored. */
  const imgSecretInputs = reactive<Record<string, string>>({})
  /**
   * What each provider's row is keyed by. Not its id, which is typed in the row's own window and
   * would close that window at every letter.
   */
  const imageRowKeys = ref(imageProviders.value.map(() => nanoid()))
  const imgEndpointDefault = (apiType: string) => {
    const defaults: Record<string, string> = {
      openai: 'https://api.openai.com/v1/images/generations',
      openrouter: 'https://openrouter.ai/api/v1/chat/completions',
    }
    return defaults[apiType] || ''
  }

  const imageModelOptions = computed(() => {
    const options: { value: string; display: string }[] = []
    for (const p of imageProviders.value) {
      for (const m of p.models) {
        options.push({
          value: `${p.id}::${m.id}`,
          display: `${p.name} / ${m.name || m.id}`,
        })
      }
    }
    return options
  })

  const addImageProvider = () => {
    const id = `img-${Date.now()}`
    imageProviders.value.push({
      id,
      name: '',
      apiType: 'openai',
      endpoint: '',
      apiKeyId: '',
      models: [],
    })
    imageRowKeys.value.push(nanoid())
    save()
  }

  const removeImageProvider = (idx: number) => {
    const provider = imageProviders.value[idx]
    imageProviders.value.splice(idx, 1)
    imageRowKeys.value.splice(idx, 1)
    save()
    // Imported configurations can deliberately share a key across services. Only a key
    // with no remaining setting references belongs exclusively to the removed provider.
    const keyId = provider?.apiKeyId
    const used =
      keyId &&
      (voiceKeyId(voice.value) === keyId ||
        collectEntries(config.exportSettings()).some((entry) => entry.secretIds?.includes(keyId)))
    if (keyId && !used) secretStore().remove(keyId)
  }

  const askRemoveImageProvider = (idx: number) => {
    const provider = imageProviders.value[idx]
    askRemoval(
      t('settings.providers.removeTitle'),
      t('settings.providers.removeImage', {
        name: provider.name || provider.id || t('settings.providers.unnamed'),
        models: String(provider.models.length),
      }),
      () => removeImageProvider(idx)
    )
  }

  const updateImageProvider = (idx: number, key: string, val: string) => {
    ;(imageProviders.value[idx] as unknown as Record<string, unknown>)[key] = val
    save()
  }

  const applyImageProviderSecret = (idx: number) => {
    const provider = imageProviders.value[idx]
    const val = imgSecretInputs[provider.id]
    if (!val) return
    const keyId = `abele-img-${provider.id.toLowerCase().replace(/[^a-z0-9-]/g, '')}`
    provider.apiKeyId = keyId
    secretStore().set(keyId, val)
    imgSecretInputs[provider.id] = ''
    saveTypedKey(keyId, provider.endpoint || imgEndpointDefault(provider.apiType))
  }

  const editingImageModel = ref<{
    pIdx: number
    mIdx: number
    model: ImageModelConfig2
    isNew: boolean
  } | null>(null)

  // Settings from another device replace the list: an open window and the model editor in it
  // stay with their own provider and model. Sync, so no save can run before they are found.
  watch(
    imageProviders,
    (after, before) => {
      const keys: string[] = after.map(() => nanoid())
      const taken = new Set<number>()
      before.forEach((_, index) => {
        const at = followItem(before, after, index, (provider) => provider.id)
        if (at < 0 || taken.has(at)) return
        taken.add(at)
        keys[at] = imageRowKeys.value[index]
      })
      imageRowKeys.value = keys
      if (editingImageModel.value)
        editingImageModel.value = followEditedModel(
          before,
          after,
          editingImageModel.value,
          (model) => model.id
        )
    },
    { flush: 'sync' }
  )

  const addImageModel = (pIdx: number) => {
    const newModel = { id: '', name: '', size: '1024x1024', outputFormat: 'png', quality: 'medium' }
    editingImageModel.value = {
      pIdx,
      mIdx: imageProviders.value[pIdx].models.length,
      model: newModel,
      isNew: true,
    }
  }

  const openImageModelEdit = (pIdx: number, mIdx: number) => {
    editingImageModel.value = {
      pIdx,
      mIdx,
      model: { ...imageProviders.value[pIdx].models[mIdx] },
      isNew: false,
    }
  }

  const onImageModelSave = (pIdx: number, mIdx: number, model: ImageModelConfig2) => {
    const models = imageProviders.value[pIdx].models
    if (mIdx >= models.length) {
      models.push(model)
    } else {
      models[mIdx] = model
    }
    save()
  }

  const removeImageModel = (pIdx: number, mIdx: number) => {
    imageProviders.value[pIdx].models.splice(mIdx, 1)
    editingImageModel.value = null
    save()
  }

  const selectDefaultImageModel = (key: string) => {
    defaultImageModel.value = key
    save()
  }

  return {
    imageRowKeys,
    imgSecretInputs,
    imgEndpointDefault,
    imageModelOptions,
    addImageProvider,
    askRemoveImageProvider,
    updateImageProvider,
    applyImageProviderSecret,
    editingImageModel,
    addImageModel,
    openImageModelEdit,
    onImageModelSave,
    removeImageModel,
    selectDefaultImageModel,
  }
}
