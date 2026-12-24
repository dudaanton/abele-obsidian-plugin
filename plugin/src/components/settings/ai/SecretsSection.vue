<template>
  <Section :title="t('settings.ai.GeneralSettings.secrets.d8707d41')">
    <template #desc>
      <I18nText :text="t('settings.rich.3cf5061d7d4aaae2', { slot0: '⟪slot0⟫' })"
        ><template #slot0><code>${abele_key:name}</code></template></I18nText
      >
    </template>

    <CardGrid>
      <Card
        v-for="(secret, sIdx) in secrets"
        :key="secret.id"
        :title="secret.name || t('settings.ai.GeneralSettings.unnamed.9edb143e')"
        :subtitle="
          editingSecretIdx === sIdx ? undefined : getSecretDisplay(secret.keyId) || '(not set)'
        "
        :clickable="editingSecretIdx !== sIdx"
        @click="startEditSecret(sIdx)"
      >
        <!--
          Clicks inside the open editor must not reach the card, which would read them as
          "open me". Save and Cancel both close the card, and the browser runs a microtask
          checkpoint between two listeners of one click — long enough for Vue to re-render
          the card as clickable again before the click finishes bubbling into it.
        -->
        <div v-if="editingSecretIdx === sIdx" class="abele-ai-secret__editor" @click.stop>
          <Input
            :model-value="secret.name"
            :placeholder="t('settings.ai.GeneralSettings.secret_name.5cdf573b')"
            @update:model-value="(v: string) => updateSecretName(sIdx, v)"
          />
          <SecretField
            :value="storedSecret(secret.keyId)"
            :model-value="secretValueInputs[secret.id] || ''"
            :placeholder="t('settings.ai.GeneralSettings.value.fb2e2c72')"
            :replace-placeholder="t('settings.ai.GeneralSettings.value.fb2e2c72')"
            @update:model-value="secretValueInputs[secret.id] = $event"
            @save="applySecretValue(sIdx)"
          />
          <Setting
            :name="t('settings.ai.GeneralSettings.allowed_addresses.0479f7eb')"
            :desc="t('settings.ai.GeneralSettings.add_an_address_from_a.f1ab507c')"
          >
            <div>
              <div v-for="origin in secret.allowedOrigins || []" :key="origin">
                <span>{{ origin }}</span>
                <Button
                  :text="t('settings.ai.GeneralSettings.remove.c3812fc4')"
                  :tooltip="t('settings.ai.GeneralSettings.remove_this_address_from_the.e14aba72')"
                  @click="removeSecretOrigin(sIdx, origin)"
                />
              </div>
              <span v-if="!secret.allowedOrigins?.length">{{
                t('settings.ai.GeneralSettings.none_yet.adb85cf2')
              }}</span>
            </div>
          </Setting>
          <div class="abele-ai-secret__row">
            <Icon
              icon="trash"
              :tooltip="t('settings.ai.GeneralSettings.remove_this_secret.42b31675')"
              @click="askRemoveSecret(sIdx)"
            />
            <Icon
              icon="x"
              :tooltip="t('settings.ai.GeneralSettings.cancel_leave_the_stored_value.ab838eaa')"
              @click="cancelEditSecret(sIdx)"
            />
          </div>
        </div>
      </Card>
    </CardGrid>

    <div class="abele-settings__ai-actions">
      <Button
        :text="t('settings.ai.GeneralSettings.add_secret.f57a23c6')"
        :tooltip="t('settings.ai.GeneralSettings.add_another_named_secret.16c8806f')"
        @click="addSecret"
      />
    </div>
  </Section>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { getSecretDisplay, storedSecret, type useAiSecrets } from '@/composables/useAiSecrets'
import I18nText from '@/components/obsidian/I18nText.vue'
import Section from '../../obsidian/Section.vue'
import Setting from '../../obsidian/Setting.vue'
import Input from '../../obsidian/Input.vue'
import Button from '../../obsidian/Button.vue'
import Card from '../../obsidian/Card.vue'
import CardGrid from '../../obsidian/CardGrid.vue'
import Icon from '../../obsidian/Icon.vue'
import SecretField from '../SecretField.vue'

const props = defineProps<{ editor: ReturnType<typeof useAiSecrets> }>()
const {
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
} = props.editor
</script>

<style lang="scss">
/** Was a bare `<template>`; the wrapper keeps the card's own column layout. */
.abele-ai-secret__editor {
  display: flex;
  flex-direction: column;
  gap: var(--size-2-1);
  min-width: 0;
}

.abele-ai-secret__row {
  display: flex;
  align-items: center;
  gap: var(--size-4-1);
  min-width: 0;
}

.abele-settings__ai-actions {
  margin-top: var(--size-4-4);
}
</style>
