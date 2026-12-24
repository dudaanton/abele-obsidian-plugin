import { ref, type Ref } from 'vue'
import { Notice, type TFile } from 'obsidian'
import type { ChatService } from '@/ai/ChatService'
import { findModelEntry, modelEntryKey } from '@/ai/modelEntries'
import type AiChatInput from '@/components/AiChatInput.vue'
import { t } from '@/i18n'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import {
  parseTemplateVariables,
  applyTemplateVariables,
  type TemplateVariable,
} from '@/templates/TemplateParser'
import { allowTemplateExecution } from '@/templates/TemplateTrust'

interface ChatPromptsOptions {
  chatService: ChatService
  chatInput: Ref<InstanceType<typeof AiChatInput> | null>
  closeSetup: () => void
  readFile: (file: TFile) => Promise<string>
}

/** A prompt note on its way into the composer: its model, its variables and what they were given. */
export function useChatPrompts({
  chatService,
  chatInput,
  closeSetup,
  readFile,
}: ChatPromptsOptions) {
  const variablesModalOpen = ref(false)
  const pendingPromptContent = ref('')
  let pendingPromptAllowsMethods = false
  const pendingPromptAllVars = ref<TemplateVariable[]>([])
  const pendingPromptUserVars = ref<TemplateVariable[]>([])

  const applyAiModelProperty = (modelKey: string | undefined) => {
    if (!modelKey) return
    const config = AbeleConfig.getInstance()
    let resolvedProviderId: string | undefined
    let resolvedModelId: string | undefined

    if (modelKey.includes('::')) {
      const [providerPart, modelPart] = modelKey.split('::')
      const provider = config.ai.providers.find(
        (p) => p.id === providerPart || p.name === providerPart
      )
      if (provider) {
        const model =
          findModelEntry(provider.models, modelPart) ??
          provider.models.find((m) => m.name === modelPart)
        if (model) {
          resolvedProviderId = provider.id
          resolvedModelId = modelEntryKey(model)
        }
      }
    } else {
      for (const p of config.ai.providers) {
        const m = findModelEntry(p.models, modelKey) ?? p.models.find((m) => m.name === modelKey)
        if (m) {
          resolvedProviderId = p.id
          resolvedModelId = modelEntryKey(m)
          break
        }
      }
    }

    if (resolvedProviderId && resolvedModelId) {
      chatService.switchModel(resolvedProviderId, resolvedModelId)
    } else {
      new Notice(t('streamB.modelNotFound.19e2c3', { v0: String(modelKey) }))
    }
  }

  const onPromptSelected = async (file: TFile) => {
    closeSetup()
    const { app } = GlobalStore.getInstance()

    const cache = app.metadataCache.getFileCache(file)
    applyAiModelProperty(cache?.frontmatter?.['ai-model'] as string | undefined)

    const content = await readFile(file)
    const body = content.replace(/^---[\s\S]*?---\n?/, '')
    const { variables, userVariables } = parseTemplateVariables(body)
    pendingPromptAllowsMethods = await allowTemplateExecution(
      file.path,
      file.basename,
      content,
      variables.some((v) => v.type === 'plugin')
    )

    if (userVariables.length > 0) {
      pendingPromptContent.value = body
      pendingPromptAllVars.value = variables
      pendingPromptUserVars.value = userVariables
      variablesModalOpen.value = true
    } else {
      const resolved = await applyTemplateVariables(
        body,
        variables,
        new Map(),
        pendingPromptAllowsMethods
      )
      chatInput.value?.setText(resolved.trim())
    }
  }

  const onPromptVariablesConfirm = async (values: Map<string, string>) => {
    variablesModalOpen.value = false
    const resolved = await applyTemplateVariables(
      pendingPromptContent.value,
      pendingPromptAllVars.value,
      values,
      pendingPromptAllowsMethods
    )
    chatInput.value?.setText(resolved.trim())
  }

  return {
    variablesModalOpen,
    pendingPromptUserVars,
    applyAiModelProperty,
    onPromptSelected,
    onPromptVariablesConfirm,
  }
}
