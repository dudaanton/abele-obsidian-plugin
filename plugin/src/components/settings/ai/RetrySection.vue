<template>
  <Section
    data-testid="settings-auto-retry"
    :title="t('settings.ai.GeneralSettings.when_a_request_fails.8adc1690')"
    :desc="t('settings.ai.GeneralSettings.retry_builtin_and_patterns')"
  >
    <Setting
      :name="t('settings.ai.GeneralSettings.try_again_automatically.84c6a3e7')"
      :desc="t('settings.ai.GeneralSettings.how_many_further_tries_after.21ca31fd')"
    >
      <Input
        :model-value="String(retry.attempts < 0 ? 3 : retry.attempts)"
        type="number"
        min="0"
        step="1"
        :disabled="retry.attempts < 0"
        @update:model-value="setRetry('attempts', Math.max(0, Math.floor(Number($event) || 0)))"
      />
    </Setting>
    <Setting
      v-if="retry.attempts !== 0"
      :name="t('settings.ai.GeneralSettings.retry_no_limit')"
      :desc="t('settings.ai.GeneralSettings.retry_no_limit_desc')"
    >
      <Checkbox
        :is-enabled="retry.attempts < 0"
        @toggle="setRetry('attempts', retry.attempts < 0 ? 3 : -1)"
      />
    </Setting>

    <Setting
      v-if="retry.attempts !== 0"
      :name="t('settings.ai.GeneralSettings.first_wait.548b0480')"
      :desc="t('settings.ai.GeneralSettings.retry_wait_seconds')"
    >
      <Input
        :model-value="String(retry.firstDelayMs / 1000)"
        type="number"
        min="0"
        step="0.1"
        @update:model-value="setRetry('firstDelayMs', Math.max(0, Number($event) || 0) * 1000)"
      />
    </Setting>
    <Setting
      v-if="retry.attempts !== 0"
      :name="t('settings.ai.GeneralSettings.retry_increase_wait')"
      :desc="t('settings.ai.GeneralSettings.retry_increase_wait_desc')"
    >
      <Checkbox
        :is-enabled="retry.increaseWait !== false"
        @toggle="setRetry('increaseWait', retry.increaseWait === false)"
      />
    </Setting>
    <Setting
      v-if="retry.attempts !== 0"
      :name="t('settings.ai.GeneralSettings.retry_patterns')"
      :desc="t('settings.ai.GeneralSettings.retry_patterns_desc')"
      :error="patternError"
    >
      <Input
        :model-value="patternInput"
        as-text-area
        :rows="Math.max(4, Math.min(9, patternInput.split(/\r?\n/).length + 1))"
        :invalid="!!patternError"
        spellcheck="false"
        @update:model-value="setRetryPatterns"
      />
    </Setting>
  </Section>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import type { useRetrySettings } from '@/composables/useRetrySettings'
import Section from '../../obsidian/Section.vue'
import Setting from '../../obsidian/Setting.vue'
import Input from '../../obsidian/Input.vue'
import Checkbox from '../../obsidian/Checkbox.vue'

/** The screen keeps the state, so a half-typed pattern outlives the section being hidden. */
const props = defineProps<{ retrySettings: ReturnType<typeof useRetrySettings> }>()
const { retry, patternInput, patternError, setRetryPatterns, setRetry } = props.retrySettings
</script>
