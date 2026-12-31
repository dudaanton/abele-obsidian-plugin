<template>
  <div class="abele-settings__ai">
    <Setting
      v-if="page === 'general'"
      :name="t('settings.ai.GeneralSettings.ai_agent.b48c8be3')"
      :desc="t('settings.ai.GeneralSettings.enable_ai_agent_features_including.f1bb9425')"
    >
      <Checkbox :is-enabled="enabled" @toggle="toggleEnabled" />
    </Setting>

    <!-- The agent's own settings over three tabs: General for what it is and where its things
         live, Models for what it talks to, Prompts for the words it uses — the rare part. -->
    <EmptyState
      v-if="!enabled && page !== 'general'"
      :text="t('settings.ai.GeneralSettings.the_ai_agent_is_off.e967af23')"
    />
    <template v-if="enabled && page === 'general'">
      <template v-if="Platform.isMobile">
        <Setting
          :name="t('settings.ai.GeneralSettings.keep_running_in_background_while.32440789')"
          :desc="t('settings.ai.GeneralSettings.play_silent_audio_while_a.325ce1f2')"
        >
          <Checkbox :is-enabled="backgroundWhileAgents" @toggle="toggleBackground('whileAgents')" />
        </Setting>
        <Setting
          :name="t('settings.ai.GeneralSettings.keep_running_in_background_always.ea405fee')"
          :desc="t('settings.ai.GeneralSettings.play_silent_audio_even_when.1582869f')"
        >
          <Checkbox :is-enabled="backgroundAlways" @toggle="toggleBackground('always')" />
        </Setting>
      </template>
      <Setting
        :name="t('settings.ai.GeneralSettings.key_destinations.fe672569')"
        :desc="t('settings.ai.GeneralSettings.review_addresses_changed_outside_this.3108ccee')"
      >
        <Button
          :text="t('settings.ai.GeneralSettings.review.aff0766a')"
          :tooltip="t('settings.ai.GeneralSettings.review_and_confirm_where_this.d9c7c591')"
          @click="reviewKeyDestinations"
        />
      </Setting>
      <RetrySection :retry-settings="retrySettings" />
      <Section :title="t('settings.ai.GeneralSettings.chat_storage.b1ad73cf')">
        <Setting
          :name="t('settings.ai.GeneralSettings.chat_path_template.306fa23b')"
          :desc="
            t('settings.ai.GeneralSettings.path_template_for_chat_files.68eb138e', {
              value0: String(NAME_TOKEN),
              value1: String(DATE_TOKEN),
            })
          "
        >
          <Input
            :model-value="chatFolder"
            :placeholder="t('settings.ai.GeneralSettings.ai_chats.f579b34b')"
            @update:model-value="updateField('chatFolder', $event)"
          />
        </Setting>

        <Setting
          :name="t('settings.ai.GeneralSettings.rewind_space_mb.a3eaae55')"
          :desc="t('settings.ai.GeneralSettings.how_much_room_on_this.f5c80989')"
        >
          <Input
            :model-value="String(rewindLimitMb)"
            placeholder="100"
            @update:model-value="updateField('rewindLimitMb', $event)"
          />
        </Setting>

        <Setting
          :name="t('settings.ai.GeneralSettings.migrate_chats.cd7a094d')"
          :desc="t('settings.ai.GeneralSettings.move_existing_chat_files_to.6ae0ce3b')"
        >
          <Button
            :text="
              migrating
                ? t('settings.ai.GeneralSettings.migrating.e3c84baf')
                : t('settings.ai.GeneralSettings.migrate.f988ed29')
            "
            :disabled="migrating"
            :tooltip="t('settings.ai.GeneralSettings.move_existing_chat_files_to.2048cf22')"
            @click="migrateChats"
          />
        </Setting>

        <Setting
          :name="t('settings.ai.GeneralSettings.comment_agent.42067bbf')"
          :desc="t('settings.ai.GeneralSettings.which_agent_answers_comment_chats.d8ddd0b0')"
        >
          <Dropdown
            :model-value="commentAgentId"
            :options="commentAgentOptions"
            @update:model-value="updateField('commentAgentId', $event)"
          />
        </Setting>

        <Setting
          :name="t('settings.ai.GeneralSettings.comment_folder.0f39b86a')"
          :desc="t('settings.ai.GeneralSettings.where_comment_chats_are_stored.dcd58501')"
        >
          <Input
            :model-value="commentFolder"
            :placeholder="t('settings.ai.GeneralSettings.ai_comments.e01654c6')"
            @update:model-value="updateField('commentFolder', $event)"
          />
        </Setting>
      </Section>

      <Section :title="t('settings.ai.GeneralSettings.skills.66d0f523')">
        <Setting
          :name="t('settings.ai.GeneralSettings.skills_folder.bc563bf9')"
          :desc="t('settings.ai.GeneralSettings.skills_here_are_offered_to.32a3926b')"
        >
          <Input
            :model-value="skillsFolder"
            :placeholder="t('settings.ai.GeneralSettings.ai_skills.cebb9b9a')"
            @update:model-value="updateField('skillsFolder', $event)"
          />
        </Setting>
      </Section>

      <Section :title="t('settings.ai.GeneralSettings.integrations.090512d9')">
        <Setting
          :name="t('settings.ai.GeneralSettings.brave_search_api_key.309e5bff')"
          :desc="t('settings.ai.GeneralSettings.stored_securely_in_keychain.0d11e7d5')"
        >
          <SecretField
            :value="storedSecret(braveSearchApiKey)"
            :model-value="braveSecretInput"
            :placeholder="'BSA...'"
            @update:model-value="braveSecretInput = $event"
            @save="applyBraveSecret"
          />
        </Setting>
      </Section>

      <SecretsSection :editor="secretsEditor" />
    </template>

    <template v-if="enabled && page === 'models'">
      <ProvidersSection :providers="providers" :provider-models="providerModels" />

      <Section
        :title="t('settings.ai.GeneralSettings.background_model.eefa747e')"
        :desc="t('settings.ai.GeneralSettings.chat_models_are_chosen_per.1867a8fa')"
      >
        <Setting
          :name="t('settings.ai.GeneralSettings.auxiliary_model.6c245762')"
          :desc="t('settings.ai.GeneralSettings.used_for_chat_titles_and.d3db0143')"
        >
          <Dropdown
            :model-value="auxModelKey"
            :options="[
              { value: '', display: t('settings.ai.GeneralSettings.same_as_the_chat.3e206eff') },
              ...modelOptions,
            ]"
            @update:model-value="selectAuxModel($event)"
          />
        </Setting>

        <Setting
          :name="t('settings.ai.GeneralSettings.sequential_auxiliary.f9fb6da7')"
          :desc="t('settings.ai.GeneralSettings.run_auxiliary_tasks_after_the.d26cd159')"
        >
          <Checkbox :is-enabled="sequentialAuxiliary" @toggle="toggleSequentialAuxiliary" />
        </Setting>
      </Section>

      <Setting
        :name="t('settings.ai.GeneralSettings.request_timeout_seconds.1b1b1d08')"
        :desc="t('settings.ai.GeneralSettings.wait_for_the_model_to.230c11b5')"
      >
        <Input
          :model-value="timeoutInput"
          data-testid="settings-request-timeout"
          :aria-invalid="timeoutError ? 'true' : undefined"
          placeholder="60"
          @update:model-value="setRequestTimeout($event)"
        />
        <div v-if="timeoutError" class="setting-item-description" role="alert">
          {{ timeoutError }}
        </div>
      </Setting>

      <Section
        :title="t('settings.ai.GeneralSettings.voice_input.8748f239')"
        :desc="t('settings.voice.description')"
      >
        <Setting :name="t('settings.voice.connection')">
          <Dropdown
            :model-value="voice.kind || 'chat'"
            :options="voiceConnectionOptions"
            @update:model-value="chooseVoiceConnection"
          />
        </Setting>
        <template v-if="voice.kind === 'local'">
          <Setting :name="t('settings.ai.GeneralSettings.language.a4fe6526')">
            <Dropdown
              :model-value="voice.localLanguage || ''"
              :options="localVoiceLanguages"
              @update:model-value="setVoice('localLanguage', $event)"
            />
          </Setting>
          <LocalSpeechModel :key="localModelLanguage" :language="localModelLanguage" />
        </template>
        <template v-else-if="voice.kind === 'speech'">
          <Setting
            :name="t('settings.voice.baseUrl')"
            :desc="t('settings.voice.baseUrlHint')"
            :error="speechAddressInvalid ? t('streamBError.speechAddress') : undefined"
          >
            <Input
              v-model:model-value="speechAddressInput"
              placeholder="https://speech.example.com/v1"
              :invalid="speechAddressInvalid"
              @commit="setVoice('speechEndpoint', $event)"
            />
          </Setting>
          <KeyAddressNotice :key-ids="[voice.speechApiKeyId]" :address="voice.speechEndpoint" />
          <Setting :name="t('settings.ai.GeneralSettings.model_id.7789530b')">
            <Input
              :model-value="voice.speechModelId || ''"
              @update:model-value="setVoice('speechModelId', $event)"
            />
          </Setting>
          <Setting
            :name="t('settings.ai.GeneralSettings.language.a4fe6526')"
            :desc="t('settings.voice.languageHint')"
          >
            <Input
              :model-value="voice.speechLanguage || ''"
              placeholder="en"
              @update:model-value="setVoice('speechLanguage', $event)"
            />
          </Setting>
          <Setting
            :name="t('settings.ai.ProviderSettings.api_key.16f0ee47')"
            :desc="t('settings.voice.keyHint')"
          >
            <SecretField
              v-model="speechSecretInput"
              :value="storedSecret(voice.speechApiKeyId || '')"
              placeholder="sk-..."
              @save="applySpeechSecret"
            >
              <template #actions>
                <Icon
                  icon="trash-2"
                  with-bg
                  :tooltip="t('settings.voice.forgetKey')"
                  @click="forgetSpeechSecret"
                />
              </template>
            </SecretField>
          </Setting>
        </template>
        <template v-else>
          <KeyAddressNotice
            :key-ids="[voiceKeyName]"
            :address="voice.endpoint || DEFAULT_TRANSCRIPTION.endpoint"
          />
          <Setting
            :name="t('settings.ai.GeneralSettings.model.5e2c614c')"
            :desc="t('settings.ai.GeneralSettings.dictate_into_the_chat_or.6ffa829a')"
          >
            <Dropdown
              :model-value="voiceModelChoice"
              :options="voiceModelOptions"
              @update:model-value="chooseVoiceModel"
            />
          </Setting>

          <Setting v-if="voiceModelNote" :name="voiceModelName" :desc="voiceModelNote" />

          <template v-if="voiceModelChoice === 'custom'">
            <Setting
              :name="t('settings.ai.GeneralSettings.model_id.7789530b')"
              :desc="t('settings.ai.GeneralSettings.any_model_that_accepts_audio.ee899177')"
            >
              <Input
                :model-value="voice.modelId"
                :placeholder="t('settings.ai.GeneralSettings.vendor_model.ba723767')"
                @update:model-value="setVoice('modelId', $event)"
              />
            </Setting>
            <Setting
              :name="t('settings.ai.GeneralSettings.endpoint.3df9726c')"
              :desc="t('settings.ai.GeneralSettings.left_empty_openrouter_s_chat.cfc34cb7')"
            >
              <Input
                :model-value="voice.endpoint"
                placeholder="https://openrouter.ai/api/v1/chat/completions"
                @update:model-value="setVoice('endpoint', $event)"
              />
            </Setting>
          </template>

          <Setting
            :name="t('settings.ai.GeneralSettings.language.a4fe6526')"
            :desc="t('settings.ai.GeneralSettings.told_to_the_model_as.35170cef')"
          >
            <Input
              :model-value="voice.language"
              :placeholder="t('settings.ai.GeneralSettings.russian.5bcc40ad')"
              @update:model-value="setVoice('language', $event)"
            />
          </Setting>

          <Setting
            :name="t('settings.ai.GeneralSettings.client_name.b6626cd7')"
            :desc="settingsLabel(CLIENT_NAME_DESCRIPTION)"
          >
            <Input
              :model-value="voice.clientName || ''"
              :placeholder="t('settings.ai.GeneralSettings.default.21b111cb')"
              @update:model-value="setVoice('clientName', $event)"
            />
          </Setting>

          <Setting
            :name="t('settings.ai.GeneralSettings.openrouter_api_key.89616b71')"
            :desc="t('settings.ai.GeneralSettings.stored_in_the_keychain_shared.26300c21')"
          >
            <SecretField
              :value="storedSecret(voiceKeyName)"
              :model-value="voiceSecretInput"
              :placeholder="'sk-or-...'"
              @update:model-value="voiceSecretInput = $event"
              @save="applyVoiceSecret"
            />
          </Setting>
        </template>
      </Section>

      <ImagesSection
        :image-providers="imageProviders"
        :default-image-model="defaultImageModel"
        :time-limit="imageGenerationTimeLimitMinutes"
        :image-models="imageModels"
        @update:time-limit="setImageTimeLimit"
      />
    </template>

    <PromptsSection v-if="enabled && page === 'prompts'" :prompt-settings="promptSettings" />

    <template v-if="enabled">
      <ConfirmModal
        v-if="pendingRemoval"
        :title="pendingRemoval.title"
        :message="pendingRemoval.message"
        :confirm-tooltip="pendingRemoval.title"
        @confirm="pendingRemoval.run()"
        @close="pendingRemoval = null"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { settingsLabel } from '@/i18n/settingsLabels'
import { t } from '@/i18n'
import { DEFAULT_REWIND_LIMIT_MB } from '@/ai/rewind/ChatRewind'
import { mobileBackground } from '@/ai/mobileBackground'
import { allowTypedKey, editAsPerson } from '@/secrets/destinations'
import { reviewKeyDestinations } from '@/secrets/destinationReview'
import { secrets as secretStore } from '@/secrets/SecretStore'
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { Notice, Platform } from 'obsidian'
import { debounceSave } from '@/helpers/beforeHidden'
import Setting from '../../obsidian/Setting.vue'
import Input from '../../obsidian/Input.vue'
import Button from '../../obsidian/Button.vue'
import Checkbox from '../../obsidian/Checkbox.vue'
import Dropdown from '../../obsidian/Dropdown.vue'
import Section from '../../obsidian/Section.vue'
import EmptyState from '../../obsidian/EmptyState.vue'
import ConfirmModal from '../../obsidian/ConfirmModal.vue'
import SecretField from '../SecretField.vue'
import KeyAddressNotice from '../KeyAddressNotice.vue'
import Icon from '@/components/obsidian/Icon.vue'
import ImagesSection from './ImagesSection.vue'
import PromptsSection from './PromptsSection.vue'
import ProvidersSection from './ProvidersSection.vue'
import RetrySection from './RetrySection.vue'
import SecretsSection from './SecretsSection.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { getLanguage } from 'obsidian'
import LocalSpeechModel from '@/components/LocalSpeechModel.vue'
import { LOCAL_LANGUAGES, localSpeechLanguage } from '@/audio/local/models'
import { DEFAULT_TRANSCRIPTION, speechEndpoint, TRANSCRIPTION_MODELS } from '@/ai/transcription'
import {
  DEFAULT_VOICE_SETTINGS,
  SPEECH_KEY_ID,
  voiceKeyId,
  type VoiceSettings,
} from '@/ai/transcriptionSettings'
import { CLIENT_NAME_DESCRIPTION } from '@/ai/client/clientName'
import { ChatStorage } from '@/ai/ChatStorage'
import { CommentService } from '@/ai/CommentService'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { useRetrySettings } from '@/composables/useRetrySettings'
import { storedSecret, useAiSecrets } from '@/composables/useAiSecrets'
import { useAiPrompts } from '@/composables/useAiPrompts'
import { useAiProviderModels } from '@/composables/useAiProviderModels'
import { useAiImageModels } from '@/composables/useAiImageModels'
import type { AiProvider } from '@/ai/types'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { requestTimeoutSeconds, MAX_REQUEST_TIMEOUT_SECONDS } from '@/ai/requestTimeout'

/** Written out in script: nested moustaches in the template confuse the Vue parser. */
const NAME_TOKEN = '{{name}}'
const DATE_TOKEN = '{{date:YYYY-MM-DD}}'

withDefaults(
  defineProps<{
    /** Which tab of the agent's settings this is. */
    page?: 'general' | 'models' | 'prompts'
  }>(),
  { page: 'general' }
)

/**
 * The question standing between a trash icon and something being gone. One slot: only one
 * dialog can be open, and holding the action itself keeps the wiring in one place.
 */
const pendingRemoval = ref<{ title: string; message: string; run: () => void } | null>(null)

function askRemoval(title: string, message: string, run: () => void): void {
  pendingRemoval.value = { title, message, run }
}

const config = AbeleConfig.getInstance()
const migrating = ref(false)

const migrateChats = async () => {
  migrating.value = true
  try {
    const count = await ChatStorage.getInstance().migrateChats()
    new Notice(
      t('settings.ai.GeneralSettings.migrated_value_chat_s.9cf610c9', { value0: String(count) })
    )
  } catch (err: unknown) {
    new Notice(
      t('settings.ai.GeneralSettings.migration_failed_value.109b5f7f', {
        value0: String(err instanceof Error ? err.message : err),
      })
    )
  } finally {
    migrating.value = false
  }
}

const enabled = ref(config.ai.enabled)
const providers = ref<AiProvider[]>(JSON.parse(JSON.stringify(config.ai.providers)))
const chatFolder = ref(config.ai.chatFolder)
const skillsFolder = ref(config.ai.skillsFolder ?? '')
/** The folder as it is saved; the field keeps the slash being typed at its end. */
const savedSkillsFolder = () => skillsFolder.value.trim().replace(/^\/+|\/+$/g, '')
const rewindLimitMb = ref(config.ai.rewindLimitMb ?? DEFAULT_REWIND_LIMIT_MB)
const commentAgentId = ref(config.ai.commentAgentId ?? '')
const commentFolder = ref(config.ai.commentFolder ?? DEFAULT_AI_SETTINGS.commentFolder)

/**
 * Utility agents are on this list on purpose, unlike the chat picker's: a comment agent is
 * meant to be a utility one, and the agent seeded for comments is created that way. The empty
 * value is the default agent, not 'none' — a comment always runs on something.
 */
const commentAgentOptions = computed(() => [
  { value: '', display: t('settings.ai.GeneralSettings.default_agent.94da52ec') },
  ...AgentRegistry.getInstance()
    .list({ includeUtility: true })
    .map((agent) => ({ value: agent.id, display: agent.name })),
])
const braveSearchApiKey = ref(config.ai.braveSearchApiKey)
const imageGenerationTimeLimitMinutes = ref(config.ai.imageGenerationTimeLimitMinutes ?? 0)
const setImageTimeLimit = (value: string) => {
  imageGenerationTimeLimitMinutes.value = Number(value) as 0 | 2 | 5 | 10 | 30
  save()
}
const imageProviders = ref(JSON.parse(JSON.stringify(config.ai.imageProviders || [])))
const defaultImageModel = ref(config.ai.defaultImageModel || '')
const secretsEditor = useAiSecrets({ config, save: () => save(), askRemoval })
const { secrets } = secretsEditor
const auxiliaryModelId = ref(config.ai.auxiliaryModelId)
const sequentialAuxiliary = ref(config.ai.sequentialAuxiliary)
const modelRequestTimeout = ref(requestTimeoutSeconds(config.ai.requestTimeoutSeconds))
const timeoutInput = ref(String(modelRequestTimeout.value))
const timeoutError = computed(() => {
  const seconds = Number(timeoutInput.value)
  return timeoutInput.value.trim() !== '' &&
    (!Number.isFinite(seconds) || seconds < 1 || seconds > MAX_REQUEST_TIMEOUT_SECONDS)
    ? t('settings.ai.GeneralSettings.enter_seconds_this_value_has.ec39a7c9')
    : ''
})

const setRequestTimeout = (value: string) => {
  timeoutInput.value = value
  if (timeoutError.value) return
  const seconds = value.trim() === '' ? requestTimeoutSeconds(undefined) : Number(value)
  modelRequestTimeout.value = seconds
  save()
}
const promptSettings = useAiPrompts({ config, save: () => save() })
const { prompts } = promptSettings

const providerModels = useAiProviderModels({
  config,
  providers,
  auxiliaryModelId,
  save: () => save(),
  saveTypedKey: (keyId, address) => saveTypedKey(keyId, address),
  askRemoval,
})
const { auxModelKey, modelOptions, selectAuxModel } = providerModels

let pendingSave = false
const write = () => {
  pendingSave = false
  void config
    .saveSettings()
    .catch((err) => console.error('[Abele] Failed to save AI settings', err))
}
const persist = debounceSave(write, 500, true)
const save = () => {
  config.editSettings(() => editAsPerson(config, applyFields))
  pendingSave = true
  persist()
}

/** A key typed beside an address, saved with it: the address is allowed, however it came. */
const saveTypedKey = (keyId: string, address: string) => {
  save()
  config.editSettings(() => allowTypedKey(config, keyId, address))
}

const applyFields = () => {
  // Merged, never rebuilt. This tab owns providers, keys and background prompts; agents,
  // scripts and chat history belong to other screens, and a wholesale rebuild would silently
  // drop whatever this component does not happen to know about.
  config.ai = {
    ...config.ai,
    enabled: enabled.value,
    backgroundWhileAgents: backgroundWhileAgents.value,
    backgroundAlways: backgroundAlways.value,
    providers: JSON.parse(JSON.stringify(providers.value)),
    auxiliaryModelId: auxiliaryModelId.value,
    sequentialAuxiliary: sequentialAuxiliary.value,
    requestTimeoutSeconds: modelRequestTimeout.value,
    chatFolder: chatFolder.value,
    rewindLimitMb: rewindLimitMb.value,
    commentAgentId: commentAgentId.value,
    commentFolder: commentFolder.value,
    skillsFolder: savedSkillsFolder(),
    braveSearchApiKey: braveSearchApiKey.value,
    imageGenerationTimeLimitMinutes: imageGenerationTimeLimitMinutes.value,
    imageProviders: JSON.parse(JSON.stringify(imageProviders.value)),
    defaultImageModel: defaultImageModel.value,
    secrets: JSON.parse(JSON.stringify(secrets.value)),
    prompts: JSON.parse(JSON.stringify(prompts.value)),
    autoRetry: { ...retry.value },
    voice: { ...voice.value },
  }
}

watch(config.version, () => {
  enabled.value = config.ai.enabled
  backgroundWhileAgents.value = config.ai.backgroundWhileAgents === true
  backgroundAlways.value = config.ai.backgroundAlways === true
  providers.value = JSON.parse(JSON.stringify(config.ai.providers))
  auxiliaryModelId.value = config.ai.auxiliaryModelId
  sequentialAuxiliary.value = config.ai.sequentialAuxiliary
  const incomingTimeout = requestTimeoutSeconds(config.ai.requestTimeoutSeconds)
  // A save completion also bumps the version. Only a changed persisted value replaces the
  // draft: an earlier valid edit finishing must not erase a newer validation error.
  if (incomingTimeout !== modelRequestTimeout.value) timeoutInput.value = String(incomingTimeout)
  modelRequestTimeout.value = incomingTimeout
  chatFolder.value = config.ai.chatFolder
  rewindLimitMb.value = config.ai.rewindLimitMb ?? DEFAULT_REWIND_LIMIT_MB
  commentAgentId.value = config.ai.commentAgentId ?? ''
  commentFolder.value = config.ai.commentFolder ?? DEFAULT_AI_SETTINGS.commentFolder
  const incomingSkillsFolder = config.ai.skillsFolder ?? ''
  if (incomingSkillsFolder !== savedSkillsFolder()) skillsFolder.value = incomingSkillsFolder
  braveSearchApiKey.value = config.ai.braveSearchApiKey
  imageGenerationTimeLimitMinutes.value = config.ai.imageGenerationTimeLimitMinutes ?? 0
  imageProviders.value = JSON.parse(JSON.stringify(config.ai.imageProviders || []))
  defaultImageModel.value = config.ai.defaultImageModel || ''
  secretsEditor.acceptIncoming()
  pendingRemoval.value = null
  promptSettings.acceptIncoming()
  retrySettings.acceptIncoming()
  voice.value = { ...DEFAULT_VOICE_SETTINGS, ...(config.ai.voice ?? {}) }
})

onBeforeUnmount(() => {
  persist.cancel()
  if (pendingSave) write()
})

const backgroundWhileAgents = ref(config.ai.backgroundWhileAgents === true)
const backgroundAlways = ref(config.ai.backgroundAlways === true)
const toggleBackground = (mode: 'whileAgents' | 'always') => {
  const value = mode === 'whileAgents' ? backgroundWhileAgents : backgroundAlways
  value.value = !value.value
  save()
  mobileBackground.configure(Platform.isMobile, {
    whileAgents: backgroundWhileAgents.value,
    always: backgroundAlways.value,
  })
}

const toggleEnabled = () => {
  enabled.value = !enabled.value
  save()
}

const toggleSequentialAuxiliary = () => {
  sequentialAuxiliary.value = !sequentialAuxiliary.value
  save()
}

// ── Web search key ──────────────────────────────────────────

const braveSecretInput = ref('')

const applyBraveSecret = () => {
  if (!braveSecretInput.value) return
  braveSearchApiKey.value = 'abele-brave-search'
  secretStore().set('abele-brave-search', braveSecretInput.value)
  braveSecretInput.value = ''
  save()
}

// ── Retrying a failed request ───────────────────────────────

const retrySettings = useRetrySettings({ config, save })
const { retry } = retrySettings

// ── Voice input ─────────────────────────────────────────────

const voice = ref<VoiceSettings>({ ...DEFAULT_VOICE_SETTINGS, ...(config.ai.voice ?? {}) })
const voiceSecretInput = ref('')
const speechSecretInput = ref('')
const speechAddressInput = ref(voice.value.speechEndpoint ?? '')
watch(
  () => voice.value.speechEndpoint,
  (endpoint) => {
    speechAddressInput.value = endpoint ?? ''
  }
)

const voiceKeyName = computed(() => voiceKeyId(voice.value))

const voiceConnectionOptions = computed(() => [
  { value: 'chat', display: t('settings.voice.chat') },
  { value: 'speech', display: t('settings.voice.speech') },
  { value: 'local', display: t('settings.voice.local') },
])
const localModelLanguage = computed(() =>
  localSpeechLanguage(voice.value.localLanguage || voice.value.language, getLanguage())
)
const localLanguageLabel = (code: string) => {
  if (code === 'ku-Kurmanji') return 'Kurmancî'
  if (code === 'ku-Sorani') return 'سۆرانی'
  try {
    return new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}
const localVoiceLanguages = computed(() => [
  { value: '', display: t('settings.voice.localDefault') },
  ...LOCAL_LANGUAGES.map((code) => ({
    value: code,
    display: localLanguageLabel(code),
  })),
])
const speechAddressInvalid = computed(() =>
  Boolean(speechAddressInput.value.trim() && !speechEndpoint(speechAddressInput.value))
)
const chooseVoiceConnection = (value: string) => {
  if (value === 'chat' || value === 'speech' || value === 'local') setVoice('kind', value)
}

const voiceModelOptions = [
  ...TRANSCRIPTION_MODELS.map((model) => ({ value: model.id, display: model.name })),
  { value: 'custom', display: t('settings.ai.GeneralSettings.something_else.b4768d66') },
]

/** A model that is not one of the two is shown as "something else", with its id spelled out. */
const voiceModelChoice = computed(() =>
  TRANSCRIPTION_MODELS.some((model) => model.id === voice.value.modelId)
    ? voice.value.modelId
    : 'custom'
)

const voiceModelName = computed(
  () => TRANSCRIPTION_MODELS.find((m) => m.id === voice.value.modelId)?.name ?? ''
)

const voiceModelNote = computed(
  () => TRANSCRIPTION_MODELS.find((m) => m.id === voice.value.modelId)?.note ?? ''
)

const saveVoice = () => save()

const setVoice = (key: keyof VoiceSettings, value: string) => {
  voice.value = { ...voice.value, [key]: value }
  saveVoice()
}

const chooseVoiceModel = (value: string) => {
  // "Something else" keeps whatever id was there rather than blanking it, so switching back
  // and forth does not lose what was typed.
  if (value !== 'custom') setVoice('modelId', value)
  else if (voiceModelChoice.value !== 'custom') setVoice('modelId', '')
}

const applyVoiceSecret = () => {
  if (!voiceSecretInput.value) return
  secretStore().set(voiceKeyName.value, voiceSecretInput.value)
  voiceSecretInput.value = ''
  saveTypedKey(voiceKeyName.value, voice.value.endpoint || DEFAULT_TRANSCRIPTION.endpoint)
}

/**
 * A typed key always gets the speech server's own slot: a named key chosen here in 2.21.0 may
 * serve other things too, so replacing it here must not overwrite it there.
 */
const applySpeechSecret = () => {
  if (!speechSecretInput.value) return
  secretStore().set(SPEECH_KEY_ID, speechSecretInput.value)
  speechSecretInput.value = ''
  voice.value = { ...voice.value, speechApiKeyId: SPEECH_KEY_ID }
  saveTypedKey(SPEECH_KEY_ID, voice.value.speechEndpoint ?? '')
}

const forgetSpeechSecret = () => {
  // A named key is only let go of here; it stays among the saved keys.
  if (voice.value.speechApiKeyId === SPEECH_KEY_ID) secretStore().set(SPEECH_KEY_ID, '')
  setVoice('speechApiKeyId', '')
}

const imageModels = useAiImageModels({
  config,
  imageProviders,
  defaultImageModel,
  voice,
  save,
  saveTypedKey,
  askRemoval,
})

const updateField = (field: string, value: string) => {
  switch (field) {
    case 'chatFolder':
      chatFolder.value = value
      break
    case 'rewindLimitMb': {
      const mb = Number(value.trim())
      // Half-typed or nonsense: the last good number stays until the field reads as one.
      if (value.trim() === '' || !Number.isFinite(mb) || mb < 0) return
      rewindLimitMb.value = mb
      break
    }
    case 'commentAgentId':
      commentAgentId.value = value
      break
    case 'skillsFolder':
      skillsFolder.value = value
      break
    case 'commentFolder':
      commentFolder.value = value
      // Ids that failed to load under the old folder deserve another try under the new one.
      CommentService.getInstance().resetMissing()
      break
  }
  save()
}
</script>
