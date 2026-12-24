<template>
  <Section :title="t('settings.ai.GeneralSettings.image_generation.8f4716e6')">
    <Setting :name="t('image.timeLimit.label')">
      <Dropdown
        :model-value="String(timeLimit)"
        :options="
          [0, 2, 5, 10, 30].map((minutes) => ({
            value: String(minutes),
            display: minutes
              ? t('image.timeLimit.minutes', { minutes })
              : t('image.timeLimit.unlimited'),
          }))
        "
        @update:model-value="emit('update:time-limit', $event)"
      />
    </Setting>
    <ProviderSettings
      v-for="(ip, ipIdx) in imageProviders"
      :key="imageRowKeys[ipIdx]"
      :name="ip.name"
      :client-name="ip.clientName"
      :secret-value="storedSecret(ip.apiKeyId)"
      :secret-input="imgSecretInputs[ip.id] || ''"
      :summary="settingsCount('model', ip.models?.length ?? 0)"
      @update:name="updateImageProvider(ipIdx, 'name', $event)"
      @update:client-name="updateImageProvider(ipIdx, 'clientName', $event)"
      @update:secret-input="imgSecretInputs[ip.id] = $event"
      @save-secret="applyImageProviderSecret(ipIdx)"
      @remove="askRemoveImageProvider(ipIdx)"
    >
      <template #identity>
        <Setting
          name="ID"
          :desc="t('settings.ai.GeneralSettings.short_identifier_used_in_model.1846b226')"
        >
          <Input
            :model-value="ip.id"
            :placeholder="
              t('settings.ai.GeneralSettings.e_g_openai.e3ce2f3c', {
                literal0: String('openai'),
              })
            "
            @update:model-value="updateImageProvider(ipIdx, 'id', $event)"
          />
        </Setting>
      </template>
      <template #endpoint>
        <Setting
          :name="t('settings.ai.GeneralSettings.api_type.72e7cc4c')"
          :desc="t('settings.ai.GeneralSettings.openai_uses_v_images_generations.12e3117d')"
        >
          <Dropdown
            :model-value="ip.apiType"
            :options="IMAGE_API_TYPES"
            @update:model-value="updateImageProvider(ipIdx, 'apiType', $event)"
          />
        </Setting>
        <Setting
          :name="t('settings.ai.GeneralSettings.endpoint.3df9726c')"
          :desc="
            t('settings.ai.GeneralSettings.leave_empty_for_default.ac9c8df3') +
            imgEndpointDefault(ip.apiType)
          "
        >
          <Input
            :model-value="ip.endpoint"
            :placeholder="imgEndpointDefault(ip.apiType)"
            @update:model-value="updateImageProvider(ipIdx, 'endpoint', $event)"
          />
        </Setting>
      </template>

      <template #model-actions>
        <Icon
          icon="plus"
          :tooltip="t('settings.ai.GeneralSettings.add_model.b2609f7d')"
          @click="addImageModel(ipIdx)"
        />
      </template>

      <CardGrid>
        <Card
          v-for="(im, imIdx) in ip.models"
          :key="imIdx"
          :title="im.name || im.id"
          :subtitle="`${ip.id}::${im.id}`"
          :meta="ip.apiType === 'openai' ? [im.size, im.quality, im.outputFormat] : []"
          clickable
          @click="openImageModelEdit(ipIdx, imIdx)"
        />
      </CardGrid>

      <ImageModelEditModal
        v-if="editingImageModel?.pIdx === ipIdx"
        :model="editingImageModel.model"
        :is-new="editingImageModel.isNew"
        :is-open-ai="ip.apiType === 'openai'"
        @save="onImageModelSave(ipIdx, editingImageModel.mIdx, $event)"
        @delete="removeImageModel(ipIdx, editingImageModel.mIdx)"
        @close="editingImageModel = null"
      />
    </ProviderSettings>

    <KeyAddressNotice
      v-for="provider in imageProviders"
      :key="provider.id"
      :key-ids="[provider.apiKeyId]"
      :address="provider.endpoint || imgEndpointDefault(provider.apiType)"
    />

    <Setting
      :name="
        imageProviders.length
          ? t('settings.ai.GeneralSettings.add_another_image_provider.fac89d72')
          : t('settings.ai.GeneralSettings.no_image_providers_yet.03ad87ca')
      "
      :desc="t('settings.ai.GeneralSettings.a_service_that_makes_pictures.a39241cb')"
    >
      <Button
        :text="t('settings.ai.GeneralSettings.add_image_provider.858726bf')"
        :tooltip="t('settings.ai.GeneralSettings.add_another_image_generation_provider.8a3f2ea9')"
        @click="addImageProvider"
      />
    </Setting>

    <Setting
      :name="t('settings.ai.GeneralSettings.default_image_model.164d9980')"
      :desc="t('settings.ai.GeneralSettings.used_when_agent_doesn_t.a37bbc88')"
    >
      <Dropdown
        :model-value="defaultImageModel"
        :options="[
          { value: '', display: t('settings.ai.GeneralSettings.not_configured.dd1841d2') },
          ...imageModelOptions,
        ]"
        @update:model-value="selectDefaultImageModel"
      />
    </Setting>
  </Section>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { settingsCount } from '@/i18n/settingsCounts'
import type { ImageProvider } from '@/ai/types'
import type { useAiImageModels } from '@/composables/useAiImageModels'
import { storedSecret } from '@/composables/useAiSecrets'
import Section from '../../obsidian/Section.vue'
import Setting from '../../obsidian/Setting.vue'
import Input from '../../obsidian/Input.vue'
import Button from '../../obsidian/Button.vue'
import Dropdown from '../../obsidian/Dropdown.vue'
import Card from '../../obsidian/Card.vue'
import CardGrid from '../../obsidian/CardGrid.vue'
import Icon from '../../obsidian/Icon.vue'
import ImageModelEditModal from '../ImageModelEditModal.vue'
import ProviderSettings from './ProviderSettings.vue'
import KeyAddressNotice from '../KeyAddressNotice.vue'

const IMAGE_API_TYPES = [
  { value: 'openai', display: 'OpenAI' },
  { value: 'openrouter', display: 'OpenRouter' },
]

const props = defineProps<{
  imageProviders: ImageProvider[]
  defaultImageModel: string
  timeLimit: number
  imageModels: ReturnType<typeof useAiImageModels>
}>()
const emit = defineEmits<{ 'update:time-limit': [minutes: string] }>()
const {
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
} = props.imageModels
</script>
