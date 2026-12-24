<template>
  <div class="abele-settings__journals">
    <div v-for="(journal, id) of journals" :key="id">
      <div class="setting-item">
        <div class="setting-item-info abele-settings__journal">
          <div class="abele-settings__journal-header">
            <div class="setting-item-name">
              {{
                journal.name
                  ? t('settings.JournalsSettings.value_journal.cc8a4dd5', {
                      value0: String(journal.name),
                    })
                  : t('settings.JournalsSettings.journal_value.06b87038', {
                      value0: String(id + 1),
                    })
              }}
            </div>
            <Icon
              icon="cross"
              :tooltip="t('settings.JournalsSettings.remove_this_journal.c3a84c0a')"
              @click="removeJournal(id)"
            />
          </div>
          <Setting :name="t('settings.JournalsSettings.default_journal.b54bf1fd')">
            <Checkbox :is-enabled="journal.isDefault" @toggle="toggleJournalDefault(journal)" />
          </Setting>
          <Setting :name="t('settings.JournalsSettings.journal_name.4a021433')">
            <Input
              v-model="journal.name"
              :placeholder="t('settings.JournalsSettings.journal_name.4a021433')"
            />
          </Setting>
          <Setting :name="t('settings.JournalsSettings.journal_type_property_value_or.04441eaf')">
            <Input
              v-model="journal.type"
              :placeholder="t('settings.JournalsSettings.type_or_regexp.241a5ad0')"
            />
          </Setting>
          <Setting
            :name="t('settings.JournalsSettings.date_property_name.8e90965d')"
            :desc="t('settings.JournalsSettings.optional.59be7133')"
          >
            <Input
              v-model="journal.dateProperty"
              :placeholder="t('settings.JournalsSettings.date_property_name.8e90965d')"
            />
          </Setting>
          <Setting
            :name="t('settings.JournalsSettings.new_journal_note_path_template.862462e1')"
            :desc="t('settings.JournalsSettings.optional.59be7133')"
          >
            <Input
              v-model="journal.newPathTemplate"
              :placeholder="t('settings.JournalsSettings.path_template.ec234daf')"
            />
          </Setting>
          <Setting
            :name="t('settings.JournalsSettings.day_of_reccurence_period_when.ae1517a9')"
            :desc="t('settings.JournalsSettings.optional_default_to_first.e58c831d')"
          >
            <Input
              :model-value="
                typedDay?.id === journal.id ? typedDay?.text : journal.dayOfPeriod?.toString()
              "
              :placeholder="t('settings.JournalsSettings.path_template.ec234daf')"
              @update:model-value="typedDay = { id: journal.id, text: $event }"
              @commit="commitDay(journal, $event)"
            />
          </Setting>
          <Setting
            :name="t('settings.JournalsSettings.template_note_path.de4db36f')"
            :desc="t('settings.JournalsSettings.optional.59be7133')"
          >
            <Search
              :model-value="journal.templatePath"
              :placeholder="t('settings.JournalsSettings.template_note_path.de4db36f')"
              :suggester="FileSuggest"
              @update:model-value="journal.templatePath = $event"
            />
          </Setting>
          <Setting :name="t('settings.JournalsSettings.journal_reccurence.8957b0f1')">
            <Dropdown
              :model-value="journal.recurrence"
              :options="journalReccurenceOptions"
              @update:model-value="
                changeJournalReccurence(journal, $event as JournalDTO['recurrence'])
              "
            />
          </Setting>
        </div>
      </div>
    </div>
    <Button
      :text="t('settings.JournalsSettings.add_journal.f49ae75e')"
      :tooltip="t('settings.JournalsSettings.add_another_journal.0d345224')"
      @click="addJournal"
    />
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { onBeforeUnmount, ref, watch } from 'vue'
import Setting from '../obsidian/Setting.vue'
import Search from '../obsidian/Search.vue'
import Input from '../obsidian/Input.vue'
import Button from '../obsidian/Button.vue'
import Dropdown from '../obsidian/Dropdown.vue'
import Icon from '../obsidian/Icon.vue'
import Checkbox from '../obsidian/Checkbox.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { FileSuggest } from '@/helpers/suggesters/FileSuggester'
import { useSettingsFields } from '@/composables/useSettingsFields'
import { Journal, type JournalDTO } from '@/entities/Journal'
import { nanoid } from 'nanoid'

const config = AbeleConfig.getInstance()

/** The day field being typed into: `4` on the way to `400` is a day nobody asked for. */
const typedDay = ref<{ id?: string; text: string } | null>(null)
// The settings closed with the field still focused: it fires no `change` then, and a day that was
// typed is kept. Before the fields below, whose own closing writes what is still waiting.
onBeforeUnmount(() => {
  const typed = typedDay.value
  const journal = typed && journals.value.find((j) => j.id === typed.id)
  if (!journal) return
  commitDay(journal, typed.text)
  setJournals(journals.value)
})

const stored = (): JournalDTO[] => config.journals.map((j) => j.toDTO())
const { shown: journals, set: setJournals } = useSettingsFields().field(stored, (list) => {
  config.journals = list.map((j) => new Journal(j))
})

const journalReccurenceOptions = [
  { value: 'daily', display: t('settings.JournalsSettings.daily.b36c2611') },
  { value: 'weekly', display: t('settings.JournalsSettings.weekly.29751324') },
  { value: 'monthly', display: t('settings.JournalsSettings.monthly.9b11f6b7') },
  { value: 'yearly', display: t('settings.JournalsSettings.yearly.6e69b59e') },
]

watch(
  journals,
  (list) => {
    // Journals that arrived from another device are shown, not an edit to save.
    if (JSON.stringify(list) !== JSON.stringify(stored())) setJournals(list)
  },
  { deep: true }
)

const removeJournal = (id: number) => {
  journals.value.splice(id, 1)
}

const addJournal = () => {
  const hasDefault = journals.value.some((j) => j.isDefault)

  journals.value.push(
    new Journal({
      id: nanoid(),
      name: '',
      type: '',
      isDefault: !hasDefault,
      dateProperty: '',
      templatePath: '',
      newPathTemplate: '',
      recurrence: 'daily',
      dayOfPeriod: 'first',
    }).toDTO()
  )
}

const toggleJournalDefault = (journal: JournalDTO) => {
  if (journal.recurrence !== 'daily') return

  journals.value.forEach((j) => {
    j.isDefault = false
  })
  journal.isDefault = true
}

/** A day is a word or a number; for anything else the field goes back to the day that is saved. */
const commitDay = (journal: JournalDTO, value: string) => {
  typedDay.value = null
  const text = value.trim()
  if (text === 'first' || text === 'last') journal.dayOfPeriod = text
  const day = /^\d+$/.test(text) ? Number(text) : 0
  if (day >= 1 && day <= 366) journal.dayOfPeriod = day
}

const changeJournalReccurence = (journal: JournalDTO, value: JournalDTO['recurrence']) => {
  if (journal.isDefault && value !== 'daily') return

  journal.recurrence = value
}
</script>

<style lang="scss">
.abele-settings__journal {
  display: flex;
  flex-direction: column;
  margin-bottom: var(--p-spacing);
}

.abele-settings__journal-header {
  margin-bottom: var(--size-4-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
</style>
