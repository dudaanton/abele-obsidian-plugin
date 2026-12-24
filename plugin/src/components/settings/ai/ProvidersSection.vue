<template>
  <Section :title="t('settings.ai.GeneralSettings.providers.996c32b3')">
    <ProviderSettings
      v-for="(provider, pIdx) in providers"
      :key="provider.id"
      :name="provider.name"
      :client-name="provider.clientName"
      :secret-value="storedSecret(provider.apiKeyId)"
      :secret-input="secretInputs[provider.id] || ''"
      :summary="settingsCount('model', provider.models?.length ?? 0)"
      @update:name="updateProvider(pIdx, 'name', $event)"
      @update:client-name="updateProvider(pIdx, 'clientName', $event)"
      @update:secret-input="secretInputs[provider.id] = $event"
      @save-secret="applyProviderSecret(pIdx)"
      @remove="askRemoveProvider(pIdx)"
    >
      <template #endpoint>
        <Setting :name="t('settings.ai.apiMode')" :desc="t('settings.ai.apiModeDescription')">
          <Dropdown
            :model-value="provider.apiMode || 'chat-completions'"
            :options="[
              { value: 'chat-completions', display: t('settings.ai.chatCompletions') },
              { value: 'responses', display: t('settings.ai.responses') },
            ]"
            @update:model-value="updateProvider(pIdx, 'apiMode', $event)"
          />
        </Setting>
        <Setting
          :name="t('settings.ai.GeneralSettings.base_url.70589413')"
          :desc="t('settings.ai.GeneralSettings.openai_compatible_api_endpoint.7e47af2e')"
        >
          <Input
            :model-value="provider.baseUrl"
            placeholder="https://api.openai.com/v1"
            @update:model-value="updateProvider(pIdx, 'baseUrl', $event)"
          />
        </Setting>
      </template>

      <template #model-actions>
        <Icon
          icon="download"
          :tooltip="t('settings.ai.GeneralSettings.fetch_models_from_api.f5eaa7ef')"
          :disabled="!provider.baseUrl || !provider.apiKeyId || fetchingModels === pIdx"
          @click="fetchModels(pIdx)"
        />
        <Icon
          icon="plus"
          :tooltip="t('settings.ai.GeneralSettings.add_model_manually.c42ee506')"
          @click="addModel(pIdx)"
        />
      </template>

      <!-- Fetched models picker -->
      <div v-if="remoteModels[provider.id]?.length" class="abele-ai-provider__remote-models">
        <div class="abele-ai-provider__remote-label">
          {{
            t('settings.sentence.c93c0ada01c57a48', {
              value0: String(remoteModels[provider.id].length),
            })
          }}
        </div>
        <input
          type="text"
          class="abele-obsidian-input"
          :placeholder="t('settings.ai.GeneralSettings.filter_models.e91fd9af')"
          :value="modelFilter[provider.id] || ''"
          @input="modelFilter[provider.id] = ($event.target as HTMLInputElement).value"
        />
        <div class="abele-ai-provider__remote-list">
          <div
            v-for="rm in filteredRemoteModels(provider.id)"
            :key="rm.id"
            class="abele-ai-provider__remote-item"
            :class="{
              'abele-ai-provider__remote-item_added': isModelAdded(pIdx, rm.id),
            }"
            @click="toggleRemoteModel(pIdx, rm.id)"
          >
            <Checkbox
              :is-enabled="isModelAdded(pIdx, rm.id)"
              @click.stop
              @toggle="toggleRemoteModel(pIdx, rm.id)"
            />
            <span>{{ rm.id }}</span>
            <span v-if="rm.owned_by" class="abele-ai-provider__remote-owner">
              {{ rm.owned_by }}
            </span>
          </div>
        </div>
      </div>

      <div v-if="fetchError[provider.id]" class="abele-ai-provider__fetch-error">
        {{ fetchError[provider.id] }}
      </div>

      <CardGrid>
        <Card
          v-for="(model, mIdx) in provider.models"
          :key="mIdx"
          :title="model.name || model.id"
          :subtitle="model.id"
          :meta="[
            formatTokens(model.contextWindow) + ' ctx',
            formatTokens(model.maxTokens) + ' out',
          ]"
          clickable
          @click="openModelEdit(pIdx, mIdx)"
        >
          <template #badges>
            <Badge
              v-if="model.supportsReasoning"
              :text="t('settings.ai.GeneralSettings.reasoning.0c4d01e8')"
            />
          </template>
        </Card>
      </CardGrid>

      <EmptyState
        v-if="!provider.models.length"
        :text="t('settings.ai.GeneralSettings.no_models_yet.36604ff4')"
      />

      <ModelEditModal
        v-if="editingModel?.pIdx === pIdx"
        :model="editingModel.model"
        :is-new="editingModel.isNew"
        @save="onModelSave(pIdx, editingModel.mIdx, $event)"
        @delete="removeModel(pIdx, editingModel.mIdx)"
        @close="editingModel = null"
      />
    </ProviderSettings>

    <KeyAddressNotice
      v-for="provider in providers"
      :key="provider.id"
      :key-ids="[provider.apiKeyId]"
      :address="provider.baseUrl"
    />

    <Setting
      :name="
        providers.length
          ? t('settings.ai.GeneralSettings.add_another_provider.91f9cd40')
          : t('settings.ai.GeneralSettings.no_providers_yet.55327313')
      "
      :desc="t('settings.ai.GeneralSettings.any_service_that_speaks_the.e99bc8c8')"
    >
      <Button
        :text="t('settings.ai.GeneralSettings.add_provider.8cd1856b')"
        :tooltip="t('settings.ai.GeneralSettings.add_another_openai_compatible_provider.14842bd7')"
        @click="addProvider"
      />
    </Setting>
  </Section>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { settingsCount } from '@/i18n/settingsCounts'
import type { AiProvider } from '@/ai/types'
import type { useAiProviderModels } from '@/composables/useAiProviderModels'
import { storedSecret } from '@/composables/useAiSecrets'
import Section from '../../obsidian/Section.vue'
import Setting from '../../obsidian/Setting.vue'
import Input from '../../obsidian/Input.vue'
import Button from '../../obsidian/Button.vue'
import Checkbox from '../../obsidian/Checkbox.vue'
import Dropdown from '../../obsidian/Dropdown.vue'
import Card from '../../obsidian/Card.vue'
import CardGrid from '../../obsidian/CardGrid.vue'
import Badge from '../../obsidian/Badge.vue'
import EmptyState from '../../obsidian/EmptyState.vue'
import Icon from '../../obsidian/Icon.vue'
import ModelEditModal from '../ModelEditModal.vue'
import ProviderSettings from './ProviderSettings.vue'
import KeyAddressNotice from '../KeyAddressNotice.vue'

const props = defineProps<{
  providers: AiProvider[]
  providerModels: ReturnType<typeof useAiProviderModels>
}>()
const {
  remoteModels,
  fetchingModels,
  fetchError,
  modelFilter,
  filteredRemoteModels,
  addProvider,
  askRemoveProvider,
  updateProvider,
  secretInputs,
  applyProviderSecret,
  fetchModels,
  isModelAdded,
  toggleRemoteModel,
  editingModel,
  addModel,
  openModelEdit,
  onModelSave,
  removeModel,
  formatTokens,
} = props.providerModels
</script>

<style lang="scss">
.abele-ai-provider__remote-models {
  margin-bottom: var(--size-4-2);
}

.abele-ai-provider__remote-label {
  font-size: var(--font-small);
  color: var(--text-muted);
  margin-bottom: var(--size-4-1);
}

.abele-ai-provider__remote-list {
  max-height: 12em;
  overflow-y: auto;
  border: 1px solid var(--background-modifier-border);
  border-radius: var(--radius-s);
}

.abele-ai-provider__remote-item {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
  padding: var(--size-4-1) var(--size-4-2);
  cursor: pointer;
  font-size: var(--font-small);
  min-width: 0;

  > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  &:hover {
    background-color: var(--background-modifier-hover);
  }

  &_added {
    background-color: var(--background-secondary);
  }
}

.abele-ai-provider__remote-owner {
  color: var(--text-faint);
  margin-left: auto;
}

.abele-ai-provider__fetch-error {
  color: var(--text-error);
  font-size: var(--font-small);
  padding: var(--size-4-1);
}
</style>
