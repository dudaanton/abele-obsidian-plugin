import { computed, ref } from 'vue'
import { DEFAULT_AI_SETTINGS, type AiPrompts } from '@/ai/types'
import type { AbeleConfig } from '@/services/AbeleConfig'

interface AiPromptsOptions {
  config: AbeleConfig
  save: () => void
}

export type PromptKey = keyof Omit<AiPrompts, 'toolDescriptions'>
export interface PromptRow {
  key: PromptKey
  name: string
  desc: string
}

/** The plugin's prompts and tool descriptions as changed here, and the one being rewritten. */
export function useAiPrompts({ config, save }: AiPromptsOptions) {
  const prompts = ref<Partial<AiPrompts>>(
    config.ai.prompts ? JSON.parse(JSON.stringify(config.ai.prompts)) : {}
  )
  const defaultPrompts = DEFAULT_AI_SETTINGS.prompts
  const customToolDescriptions = computed(() => prompts.value.toolDescriptions || {})

  const onToolDescriptionUpdate = (toolName: string, value: string) => {
    const descs = { ...(prompts.value.toolDescriptions || {}) }
    if (value) {
      descs[toolName] = value
    } else {
      delete descs[toolName]
    }
    prompts.value = { ...prompts.value, toolDescriptions: descs }
    save()
  }

  const updatePrompt = (field: keyof Omit<AiPrompts, 'toolDescriptions'>, value: string) => {
    prompts.value = { ...prompts.value, [field]: value }
    save()
  }

  const editingPrompt = ref<PromptRow | null>(null)
  const promptDraft = ref('')
  const editPrompt = (row: PromptRow) => {
    promptDraft.value = prompts.value[row.key] || ''
    editingPrompt.value = row
  }
  /** Saved as typed; left empty, the plugin's own words are used again. */
  const savePrompt = () => {
    if (editingPrompt.value) updatePrompt(editingPrompt.value.key, promptDraft.value)
    editingPrompt.value = null
  }

  const editingTools = ref(false)
  const toolDescriptionsChanged = computed(
    () => Object.values(customToolDescriptions.value).filter(Boolean).length
  )

  /** Changed means other words than the plugin's own; the same words typed in are not a change. */
  const isChanged = (key: PromptKey) => {
    const own = prompts.value[key]
    return !!own && own.trim() !== (defaultPrompts[key] || '').trim()
  }

  const acceptIncoming = () => {
    prompts.value = JSON.parse(JSON.stringify(config.ai.prompts || {}))
  }

  return {
    prompts,
    defaultPrompts,
    customToolDescriptions,
    onToolDescriptionUpdate,
    editingPrompt,
    promptDraft,
    editPrompt,
    savePrompt,
    editingTools,
    toolDescriptionsChanged,
    isChanged,
    acceptIncoming,
  }
}
