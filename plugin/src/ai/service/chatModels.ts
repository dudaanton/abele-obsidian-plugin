import { AbeleConfig } from '@/services/AbeleConfig'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { providerKey } from '@/secrets/destinations'
import { AgentRegistry } from '../agents/AgentRegistry'
import type { ChatSession } from '../ChatSession'
import type { ModelConfig } from '../client'
import { findModelEntry } from '../modelEntries'
import { requestTimeoutSeconds } from '../requestTimeout'

export function activeModelConfig(): ModelConfig {
  const config = AbeleConfig.getInstance().ai

  let provider = config.providers.find((p) => p.id === config.activeProviderId)
  if (!provider || provider.models.length === 0) {
    provider = config.providers.find((p) => p.models.length > 0)
  }
  if (!provider) throw new UiError(uiMessage('streamBError.22b988efd0'))

  let model = findModelEntry(provider.models, config.activeModelId)
  if (!model) {
    model = provider.models[0]
  }

  return {
    id: model.id,
    name: model.name,
    baseUrl: provider.baseUrl,
    apiMode: provider.apiMode,
    promptCacheKey: provider.promptCacheKey,
    clientName: provider.clientName,
    requestTimeoutSeconds: requestTimeoutSeconds(
      model.requestTimeoutSeconds,
      config.requestTimeoutSeconds
    ),
    ...providerKey(provider.apiKeyId, provider.baseUrl, AbeleConfig.getInstance()),
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    supportsReasoning: model.supportsReasoning,
    reasoningDisabled: model.reasoningDisabled,
    reasoningEffort: model.reasoningEffort,
  }
}

/**
 * The model for the plugin's own background work on a chat — naming it, compacting it.
 *
 * Asked in order: what the agent says, then the plugin-wide setting, then the model the chat
 * is already talking to. That last step is the point: this used to fall through to the
 * globally "active" model, which itself falls back to the first model of the first provider,
 * so a chat could have its title written by a model nobody chose for anything.
 *
 * The chat is optional because the old signature had no argument, and the plugin has one
 * caller — the background prompts screen — with no chat in hand.
 */
export function auxiliaryModelConfig(session?: ChatSession): ModelConfig {
  const config = AbeleConfig.getInstance().ai

  const agent = session?.agent.value
  if (agent) {
    const ownChoice = AgentRegistry.getInstance().resolveModel(agent, { background: true })
    if (ownChoice) return ownChoice
  }

  const choice = config.auxiliaryModelId ?? ''
  const [providerId, modelId] = choice.includes('::') ? choice.split('::') : ['', choice]
  for (const provider of choice ? config.providers : []) {
    if (providerId && provider.id !== providerId) continue
    const model = findModelEntry(provider.models, modelId)
    if (model) {
      return {
        id: model.id,
        name: model.name,
        baseUrl: provider.baseUrl,
        apiMode: provider.apiMode,
        promptCacheKey: provider.promptCacheKey,
        clientName: provider.clientName,
        requestTimeoutSeconds: requestTimeoutSeconds(
          model.requestTimeoutSeconds,
          config.requestTimeoutSeconds
        ),
        ...providerKey(provider.apiKeyId, provider.baseUrl, AbeleConfig.getInstance()),
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        supportsReasoning: model.supportsReasoning,
        reasoningDisabled: model.reasoningDisabled,
        reasoningEffort: model.reasoningEffort,
      }
    }
  }

  return session?.activeModel() ?? activeModelConfig()
}

/** Resolve model config for specific provider+model IDs (used by per-session model) */
export function modelConfigFor(providerId: string, modelId: string): ModelConfig {
  const config = AbeleConfig.getInstance().ai

  let provider = config.providers.find((p) => p.id === providerId)
  if (!provider || provider.models.length === 0) {
    provider = config.providers.find((p) => p.models.length > 0)
  }
  if (!provider) throw new UiError(uiMessage('streamBError.22b988efd0'))

  let model = findModelEntry(provider.models, modelId)
  if (!model) {
    model = provider.models[0]
  }

  return {
    id: model.id,
    name: model.name,
    baseUrl: provider.baseUrl,
    apiMode: provider.apiMode,
    promptCacheKey: provider.promptCacheKey,
    clientName: provider.clientName,
    ...providerKey(provider.apiKeyId, provider.baseUrl, AbeleConfig.getInstance()),
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    supportsReasoning: model.supportsReasoning,
    reasoningDisabled: model.reasoningDisabled,
    reasoningEffort: model.reasoningEffort,
    requestTimeoutSeconds: requestTimeoutSeconds(
      model.requestTimeoutSeconds,
      config.requestTimeoutSeconds
    ),
  }
}
