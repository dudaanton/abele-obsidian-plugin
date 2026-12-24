<template>
  <!-- What the plugin tells the models, rarely changed: a prompt a row, saying whether it is
       still the plugin's own, and its words in a window of their own. -->
  <Section
    :title="t('settings.ai.GeneralSettings.prompts.5f2e66e6')"
    :desc="t('settings.ai.GeneralSettings.what_the_plugin_says_to.b62716b4')"
  >
    <Setting
      :name="t('settings.ai.GeneralSettings.tool_descriptions.eb258712')"
      :desc="t('settings.ai.GeneralSettings.what_each_tool_tells_the.577cc136')"
    >
      <StatusDot
        v-if="toolDescriptionsChanged"
        tone="accent"
        :label="
          t('settings.ai.GeneralSettings.value_changed_from_the_plugin.6bb25106', {
            value0: String(toolDescriptionsChanged),
          })
        "
      />
      <Icon
        icon="pencil"
        :tooltip="t('settings.ai.GeneralSettings.change_what_the_tools_tell.4a192e39')"
        @click="editingTools = true"
      />
    </Setting>
    <Setting v-for="row in PROMPT_ROWS" :key="row.key" :name="row.name" :desc="row.desc">
      <StatusDot
        v-if="isChanged(row.key)"
        tone="accent"
        :label="t('settings.ai.GeneralSettings.changed_from_the_plugin_s.5eaba5ab')"
      />
      <Icon
        icon="pencil"
        :tooltip="
          t('settings.ai.GeneralSettings.change_the_value_prompt.e3b3d921', {
            value0: String(row.name.toLowerCase()),
          })
        "
        @click="editPrompt(row)"
      />
    </Setting>
  </Section>

  <ObsidianModal v-if="editingPrompt" :title="editingPrompt.name" @close="editingPrompt = null">
    <p class="abele-ai-prompts__about">{{ editingPrompt.desc }}</p>
    <Input
      v-model="promptDraft"
      as-text-area
      class="abele-ai-prompts__text"
      :rows="12"
      :placeholder="defaultPrompts[editingPrompt.key]"
      :aria-label="editingPrompt.name"
    />
    <template #footer>
      <Button
        :text="t('settings.ai.GeneralSettings.use_the_default.76f7faf5')"
        :tooltip="t('settings.ai.GeneralSettings.go_back_to_the_plugin.03eb09fb')"
        :disabled="!promptDraft"
        @click="promptDraft = ''"
      />
      <Button
        :text="t('settings.ai.GeneralSettings.cancel.19766ed6')"
        :tooltip="t('settings.ai.GeneralSettings.close_this_and_change_nothing.80f7e492')"
        @click="editingPrompt = null"
      />
      <Button
        :text="t('settings.ai.GeneralSettings.save.1509f561')"
        :tooltip="t('settings.ai.GeneralSettings.use_these_words_from_now.0d2b4a3d')"
        accent
        @click="savePrompt"
      />
    </template>
  </ObsidianModal>

  <ObsidianModal
    v-if="editingTools"
    :title="t('settings.ai.GeneralSettings.tool_descriptions.eb258712')"
    size="wide"
    @close="editingTools = false"
  >
    <ToolDescriptions :descriptions="customToolDescriptions" @update="onToolDescriptionUpdate" />
    <template #footer>
      <Button
        :text="t('settings.ai.GeneralSettings.done.11a6767d')"
        :tooltip="t('settings.ai.GeneralSettings.close_this_window.3f02fc8e')"
        accent
        @click="editingTools = false"
      />
    </template>
  </ObsidianModal>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { MEMORY_PLACEHOLDER } from '@/ai/agents/memory'
import type { PromptRow, useAiPrompts } from '@/composables/useAiPrompts'
import Section from '../../obsidian/Section.vue'
import Setting from '../../obsidian/Setting.vue'
import Input from '../../obsidian/Input.vue'
import Button from '../../obsidian/Button.vue'
import ObsidianModal from '../../obsidian/Modal.vue'
import Icon from '../../obsidian/Icon.vue'
import StatusDot from '../../obsidian/StatusDot.vue'
import ToolDescriptions from './ToolDescriptions.vue'

/** Written out in script: nested moustaches in the template confuse the Vue parser. */
const MESSAGES_TOKEN = '{{messages}}'
const MEMORY_TOKEN = MEMORY_PLACEHOLDER

const props = defineProps<{ promptSettings: ReturnType<typeof useAiPrompts> }>()
const {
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
} = props.promptSettings

/** The plugin's own prompts, each in the words of the work it does. */
const PROMPT_ROWS: PromptRow[] = [
  {
    key: 'memoryTemplate',
    name: t('settings.ai.GeneralSettings.agent_memory.f3cd4df6'),
    desc: t('settings.ai.GeneralSettings.how_what_an_agent_was.45d8f0ab', {
      value0: String(MEMORY_TOKEN),
    }),
  },
  {
    key: 'titleGeneration',
    name: t('settings.ai.GeneralSettings.chat_titles.950a9874'),
    desc: t('settings.ai.GeneralSettings.names_a_chat_from_its.b2ea780a', {
      value0: String(MESSAGES_TOKEN),
    }),
  },
  {
    key: 'titleSystem',
    name: t('settings.ai.GeneralSettings.chat_titles_system.2f3fd2f9'),
    desc: t('settings.ai.GeneralSettings.what_the_model_that_names.4a08978e'),
  },
  {
    key: 'recapPrompt',
    name: t('settings.ai.GeneralSettings.chat_recap.adaaf80a'),
    desc: t('settings.ai.GeneralSettings.the_sentence_on_a_chat.af42907c', {
      value0: String(MESSAGES_TOKEN),
    }),
  },
  {
    key: 'summaryPrompt',
    name: t('settings.ai.GeneralSettings.chat_summary.b82dab10'),
    desc: t('settings.ai.GeneralSettings.the_short_line_under_a.c81696a8', {
      value0: String(MESSAGES_TOKEN),
    }),
  },
  {
    key: 'compactPrompt',
    name: t('settings.ai.GeneralSettings.compacting.df77799c'),
    desc: t('settings.ai.GeneralSettings.how_a_long_conversation_is.fb14c886', {
      value0: String(MESSAGES_TOKEN),
    }),
  },
]
</script>

<style lang="scss">
.abele-ai-prompts__about {
  margin-top: 0;
  color: var(--text-muted);
  font-size: var(--font-ui-small);
}

.abele-ai-prompts__text {
  width: 100%;
}

.abele-ai-prompts__text textarea.abele-obsidian-input__base {
  width: 100%;
  font-family: var(--font-monospace);
  font-size: var(--font-ui-small);
}
</style>
