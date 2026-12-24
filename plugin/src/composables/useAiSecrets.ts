import { computed, reactive, ref } from 'vue'
import { Notice } from 'obsidian'
import { nanoid } from 'nanoid'
import { t } from '@/i18n'
import { savedKeysWithIds } from '@/ai/savedKeyIds'
import type { AiSecret } from '@/ai/types'
import { secrets as secretStore } from '@/secrets/SecretStore'
import type { AbeleConfig } from '@/services/AbeleConfig'
import type { AskSettingsRemoval } from './useAiProviderModels'

/** The key stored under an id, re-read whenever the keys change. */
export const storedSecret = (secretId: string): string => {
  void secretStore().version.value
  return secretId ? secretStore().get(secretId) : ''
}

export const getSecretDisplay = (secretId: string): string => {
  if (!secretId) return ''
  const secret = secretStore().get(secretId)
  if (!secret) return ''
  if (secret.length <= 8) return '••••••••'
  return secret.slice(0, 4) + '••••' + secret.slice(-4)
}

interface AiSecretsOptions {
  config: AbeleConfig
  save: () => void
  askRemoval: AskSettingsRemoval
}

/** The named keys and the one card open for editing, followed by identity as the list changes. */
export function useAiSecrets({ config, save, askRemoval }: AiSecretsOptions) {
  const secretRows = (items: AiSecret[]) =>
    savedKeysWithIds(JSON.parse(JSON.stringify(items)) as AiSecret[])
  const secrets = ref(secretRows(config.ai.secrets || []))
  const secretValueInputs = reactive<Record<string, string>>({})

  const editingSecretId = ref<string | null>(null)
  const editingSecretIdx = computed(() =>
    secrets.value.findIndex((secret) => secret.id === editingSecretId.value)
  )

  /** The name the open card started with, or was given on another device since, so that
      cancelling puts it back. */
  let secretNameBefore = ''
  /** The names typed into the open card: each is saved, and comes back with the settings. */
  const typedNames = new Set<string>()
  /** A secret added but never stored — cancelling it should leave nothing behind. */
  let secretIsNew = false

  const getSecretFullValue = (secretId: string): string => {
    if (!secretId) return ''
    return secretStore().get(secretId) || ''
  }

  const addSecret = () => {
    secrets.value.push({ id: nanoid(), name: '', keyId: '' })
    startEditSecret(secrets.value.length - 1)
    secretIsNew = true
  }

  const startEditSecret = (idx: number) => {
    const secret = secrets.value[idx]
    editingSecretId.value = secret.id
    secretNameBefore = secret.name
    typedNames.clear()
    secretIsNew = false
    secretValueInputs[secret.id] = secret.keyId ? getSecretFullValue(secret.keyId) : ''
  }

  /** Closes the card and undoes the sitting, unsaved edit — the name included. */
  const cancelEditSecret = (idx: number) => {
    editingSecretId.value = null
    secretValueInputs[secrets.value[idx].id] = ''
    if (secretIsNew) {
      secrets.value.splice(idx, 1)
    } else {
      secrets.value[idx].name = secretNameBefore
    }
    secretIsNew = false
    save()
  }

  const askRemoveSecret = (idx: number) => {
    const secret = secrets.value[idx]
    askRemoval(
      t('settings.ai.GeneralSettings.remove_secret.1422ca6e'),
      t('settings.secrets.removeNamed', {
        name: secret.name || t('settings.parts.9edb143e79ddd491'),
      }),
      () => {
        const current = secrets.value.findIndex((entry) => entry.id === secret.id)
        if (current !== -1) removeSecret(current)
      }
    )
  }

  const removeSecret = (idx: number) => {
    const secret = secrets.value[idx]
    if (secret.keyId) {
      try {
        secretStore().set(secret.keyId, '')
      } catch {
        // Invalid keyId from older version — skip keychain cleanup
      }
    }
    secrets.value.splice(idx, 1)
    // Row indices changed: neither an open editor nor a reveal choice belongs to its neighbour.
    editingSecretId.value = null
    secretIsNew = false
    for (const key of Object.keys(secretValueInputs)) delete secretValueInputs[key]
    save()
  }

  const removeSecretOrigin = (idx: number, origin: string) => {
    secrets.value[idx].allowedOrigins = (secrets.value[idx].allowedOrigins ?? []).filter(
      (entry: string) => entry !== origin
    )
    save()
  }

  const updateSecretName = (idx: number, name: string) => {
    secrets.value[idx].name = name
    if (secrets.value[idx].id === editingSecretId.value) typedNames.add(name)
    save()
  }

  const applySecretValue = (idx: number) => {
    const secret = secrets.value[idx]
    if (!secret || secret.id !== editingSecretId.value) return
    const value = secretValueInputs[secret.id]
    if (!value) return
    if (!secret.keyId || !/^[a-z0-9-]+$/.test(secret.keyId)) {
      secret.keyId = `abele-secret-${nanoid(8)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '0')}`
    }
    secretStore().set(secret.keyId, value)
    secretValueInputs[secret.id] = ''
    editingSecretId.value = null
    secretIsNew = false
    // Force re-render so getSecretDisplay() re-evaluates with the new keychain value
    secrets.value = [...secrets.value]
    save()
    new Notice(
      t('settings.ai.GeneralSettings.saved_value_to_the_keychain.9ec0f101', {
        value0: String(secret.name || t('settings.terms.theSecret')),
      })
    )
  }

  /** The saved list as it is now. A draft or an open card whose key is gone goes with it. */
  const acceptIncoming = () => {
    secrets.value = secretRows(config.ai.secrets || [])
    const retained = new Set(secrets.value.map((secret) => secret.id))
    for (const id of Object.keys(secretValueInputs))
      if (!retained.has(id)) delete secretValueInputs[id]
    if (editingSecretId.value && !retained.has(editingSecretId.value)) {
      editingSecretId.value = null
      secretIsNew = false
    }
    const open = secrets.value[editingSecretIdx.value]
    if (open && !typedNames.has(open.name)) secretNameBefore = open.name
  }

  return {
    secrets,
    secretValueInputs,
    editingSecretIdx,
    addSecret,
    startEditSecret,
    cancelEditSecret,
    askRemoveSecret,
    removeSecretOrigin,
    updateSecretName,
    applySecretValue,
    acceptIncoming,
  }
}
