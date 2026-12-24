<template>
  <div class="abele-settings__finance">
    <h3>{{ t('settings.FinanceSettings.transactions.3e5136fd') }}</h3>
    <Setting
      :name="t('settings.FinanceSettings.transaction_path_template.39b564b9')"
      :desc="
        t('settings.FinanceSettings.template_for_new_transaction_file.0e3740ec', {
          literalDate: '{{date:FORMAT}}',
          literal0: String('{{title}}'),
          literal1: String('{{from}}'),
          literal2: String('{{to}}'),
          literal3: String('{{amount}}'),
          literal4: String('{{currency}}'),
        })
      "
    >
      <Input
        :model-value="transactionPathTemplate"
        :placeholder="
          t('settings.FinanceSettings.e_g_finance_transactions_date.1fe69c45', {
            literal1: String('Finance/Transactions/{{date:YYYY/MM}}/{{title}}'),
          })
        "
        @update:model-value="transactionPathTemplateChanged"
      />
    </Setting>
    <Setting
      :name="t('settings.FinanceSettings.transaction_template_note.010eab6c')"
      :desc="t('settings.FinanceSettings.path_to_a_template_note.397b813a')"
    >
      <Search
        :model-value="transactionTemplatePath"
        :placeholder="t('settings.FinanceSettings.path_to_template_note.18b70a08')"
        :suggester="FileSuggest"
        @update:model-value="transactionTemplatePathChanged"
      />
    </Setting>
    <Setting
      :name="t('settings.FinanceSettings.default_currency.67e65877')"
      :desc="t('settings.FinanceSettings.default_currency_code_for_new.7d536f52')"
    >
      <Input
        :model-value="defaultCurrency"
        :placeholder="t('settings.FinanceSettings.e_g_eur.00afdaf5', { literal0: String('EUR') })"
        @update:model-value="defaultCurrencyChanged"
      />
    </Setting>
    <Setting
      :name="t('settings.FinanceSettings.pinned_currencies.b882d6bc')"
      :desc="t('settings.FinanceSettings.comma_separated_currencies_to_show.c63a2698')"
    >
      <Input
        :model-value="pinnedCurrencies"
        :placeholder="
          t('settings.FinanceSettings.e_g_eur_usd_gbp.768ebc64', {
            literal0: String('EUR, USD, GBP'),
          })
        "
        @update:model-value="pinnedCurrenciesChanged"
      />
    </Setting>

    <h3>{{ t('settings.FinanceSettings.exchange_rates.a1875e41') }}</h3>
    <Setting
      :name="t('settings.FinanceSettings.fetch_today_s_rates.c175748e')"
      :desc="t('settings.FinanceSettings.once_a_day_from_a.73d47942')"
    >
      <Checkbox :is-enabled="exchangeRates.enabled" @toggle="fetchRatesToggled" />
    </Setting>
    <template v-if="exchangeRates.enabled">
      <Setting
        :name="t('settings.FinanceSettings.show_sums_in.86b3b3d2')"
        :desc="t('settings.FinanceSettings.the_currency_a_sum_of.42c9988d')"
      >
        <Input
          :model-value="exchangeRates.display"
          placeholder="USD"
          @update:model-value="displayChanged"
        />
      </Setting>
      <!-- Where the rates stand, in one quiet line: their day and source, what failed, which
           currency has none. -->
      <Setting :name="t('settings.FinanceSettings.rates.54dd2169')" :desc="ratesLine">
        <Icon
          icon="refresh-cw"
          :disabled="exchangeRates.updating || !exchangeRates.refresh"
          :tooltip="t('settings.FinanceSettings.fetch_today_s_rates_now.68e35189')"
          @click="exchangeRates.refresh?.()"
        />
      </Setting>
    </template>

    <h3>{{ t('settings.FinanceSettings.firefly_iii_migration.59031cf7') }}</h3>
    <Setting
      :name="t('settings.FinanceSettings.firefly_iii_url.3050cc31')"
      :desc="t('settings.FinanceSettings.base_url_of_your_firefly.f8d2bb5a')"
    >
      <Input
        :model-value="fireflyBaseUrl"
        :placeholder="
          t('settings.FinanceSettings.e_g_https_firefly_example.6999e343', {
            literal1: String('https://firefly.example.com'),
          })
        "
        @update:model-value="fireflyBaseUrlChanged"
      />
    </Setting>
    <KeyAddressNotice :key-ids="[FIREFLY_TOKEN_KEY_ID]" :address="settings.fireflyBaseUrl" />
    <Setting
      :name="t('settings.FinanceSettings.firefly_iii_token.45c3acb2')"
      :desc="t('settings.FinanceSettings.personal_access_token_for_firefly.7deff96a')"
    >
      <SecretField
        v-model="tokenInput"
        :value="fireflyToken"
        :placeholder="t('settings.FinanceSettings.enter_your_firefly_iii_token.c1c8a788')"
        :replace-placeholder="t('settings.FinanceSettings.new_token.564f08bc')"
        :save-tooltip="t('settings.FinanceSettings.save_the_token.8326f085')"
        :what="t('settings.FinanceSettings.the_token.d22bffce')"
        @save="saveToken"
      >
        <template #actions>
          <Icon
            icon="trash-2"
            with-bg
            :tooltip="t('settings.FinanceSettings.forget_the_token.961a44b9')"
            @click="forgetToken"
          />
        </template>
      </SecretField>
    </Setting>
    <Setting
      :name="t('settings.FinanceSettings.accounts_folder.8f9b5bf3')"
      :desc="t('settings.FinanceSettings.folder_for_account_notes_created.dab1fa98')"
    >
      <Search
        :model-value="accountsFolder"
        :placeholder="t('settings.FinanceSettings.enter_accounts_folder_path.93935780')"
        :suggester="FolderSuggest"
        @update:model-value="accountsFolderChanged"
      />
    </Setting>
    <Setting
      :name="t('settings.FinanceSettings.categories_folder.60253c7c')"
      :desc="t('settings.FinanceSettings.folder_for_category_notes_created.9f0764fe')"
    >
      <Search
        :model-value="financeCategoriesFolder"
        :placeholder="t('settings.FinanceSettings.enter_categories_folder_path.306fac3f')"
        :suggester="FolderSuggest"
        @update:model-value="financeCategoriesFolderChanged"
      />
    </Setting>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { saidWords } from '@/i18n/saidWords'
import {
  FIREFLY_TOKEN_KEY_ID,
  fireflyToken as readFireflyToken,
  setFireflyToken,
} from '@/secrets/legacy'
import { computed, onBeforeUnmount, ref } from 'vue'
import { uiTimers } from '@/helpers/viewDocument'
import Setting from '../obsidian/Setting.vue'
import Search from '../obsidian/Search.vue'
import Input from '../obsidian/Input.vue'
import Icon from '../obsidian/Icon.vue'
import SecretField from './SecretField.vue'
import { secrets } from '@/secrets/SecretStore'
import { FolderSuggest } from '@/helpers/suggesters/FolderSuggester'
import { FileSuggest } from '@/helpers/suggesters/FileSuggester'
import { folderText, useSettingsFields } from '@/composables/useSettingsFields'
import { AbeleConfig } from '@/services/AbeleConfig'
import { debounceSave } from '@/helpers/beforeHidden'
import dayjs from 'dayjs'
import { streamBDate } from '@/i18n/streamBDate'
import Checkbox from '../obsidian/Checkbox.vue'
import { exchangeRates, ratesStatus } from '@/finance/rates/exchangeRates'
import { GlobalStore } from '@/stores/GlobalStore'
import {
  acceptDestinations,
  allowTypedKey,
  editAsPerson,
  keyDestinations,
} from '@/secrets/destinations'
import KeyAddressNotice from './KeyAddressNotice.vue'

// Both are settings that travel; the store follows them once they are saved.
const fetchRatesToggled = () => {
  const config = AbeleConfig.getInstance()
  config.editSettings(() => {
    config.fetchExchangeRates = !config.fetchExchangeRates
  })
  exchangeRates.enabled = config.fetchExchangeRates
  void config.saveSettings()
}

const saveDisplay = debounceSave(async () => {
  await AbeleConfig.getInstance().saveSettings()
}, 500)

const displayChanged = (value: string) => {
  const config = AbeleConfig.getInstance()
  config.editSettings(() => {
    config.displayCurrency = value.trim().toUpperCase() || 'USD'
  })
  exchangeRates.display = config.displayCurrency
  saveDisplay()
}

/** Held currencies today's table has no rate for. */
const withoutRate = computed(() => {
  const table = exchangeRates.table
  if (!table) return []
  const held = new Set<string>()
  const list = GlobalStore.getInstance().accountsList.value
  for (const [, account] of list?.accounts ?? [])
    if (account.currency) held.add(account.currency.toUpperCase())
  return [...held].filter((c) => c !== 'USD' && !table.rates[c]).sort()
})

// Each source says its own reason; they are kept as one line.
const ratesError = computed(() =>
  (exchangeRates.lastError ?? '').split('; ').map(saidWords).join('; ')
)

const ratesLine = computed(() => {
  const table = exchangeRates.table
  if (exchangeRates.updating) return t('settings.FinanceSettings.fetching_today_s_rates.1182bcb9')
  if (!table)
    return exchangeRates.lastError
      ? t('settings.FinanceSettings.could_not_fetch_value.ae250f78', {
          value0: ratesError.value,
        })
      : t('settings.FinanceSettings.not_fetched_yet.21ca804f')
  const day = streamBDate(dayjs(table.fetchedOn), 'D MMM')
  const parts = [
    ratesStatus() === 'stale'
      ? t('settings.FinanceSettings.could_not_update_since_value.9af0a0fc', {
          value0: String(day),
          value1: String(ratesError.value ? `: ${ratesError.value}` : ''),
        })
      : t('settings.FinanceSettings.from_value_value.11c05045', {
          value0: String(day),
          value1: String(exchangeRates.source),
        }),
  ]
  if (withoutRate.value.length)
    parts.push(
      t('settings.FinanceSettings.no_rate_for_value_left.b8718978', {
        value0: String(withoutRate.value.join(', ')),
      })
    )
  return `${parts.join('. ')}.`
})

const { field } = useSettingsFields()
const settings = AbeleConfig.getInstance()

const { shown: transactionPathTemplate, set: transactionPathTemplateChanged } = field(
  () => settings.transactionPathTemplate,
  (value) => (settings.transactionPathTemplate = value.trim())
)

const { shown: transactionTemplatePath, set: transactionTemplatePathChanged } = field(
  () => settings.transactionTemplatePath,
  (value) => (settings.transactionTemplatePath = value.trim())
)

const { shown: accountsFolder, set: accountsFolderChanged } = field(
  () => settings.accountsFolder,
  (value) => (settings.accountsFolder = folderText(value))
)

const { shown: financeCategoriesFolder, set: financeCategoriesFolderChanged } = field(
  () => settings.financeCategoriesFolder,
  (value) => (settings.financeCategoriesFolder = folderText(value))
)

const { shown: defaultCurrency, set: defaultCurrencyChanged } = field(
  () => settings.defaultCurrency,
  (value) => (settings.defaultCurrency = value.trim().toUpperCase())
)

const { shown: pinnedCurrencies, set: pinnedCurrenciesChanged } = field(
  () => settings.pinnedCurrencies,
  (value) => (settings.pinnedCurrencies = value.trim())
)

/**
 * Typing the address allows the token to go to it — once the typing stops, so no half-typed
 * address is allowed on the way, and never one that arrived from another device meanwhile.
 */
let acceptTimer = 0
const acceptTyped = () => {
  uiTimers.clearTimeout(acceptTimer)
  acceptTimer = 0
  if (settings.fireflyBaseUrl !== typedAddress) return
  acceptDestinations(
    keyDestinations(settings).filter(({ keyId }) => keyId === FIREFLY_TOKEN_KEY_ID)
  )
}
let typedAddress = ''
onBeforeUnmount(() => acceptTimer && acceptTyped())
const { shown: fireflyBaseUrl, set: fireflyBaseUrlChanged } = field(
  () => settings.fireflyBaseUrl,
  (value) => {
    typedAddress = value.trim().replace(/\/$/, '')
    // The device's list waits for the typing to stop; the setting is the person's at once.
    editAsPerson(settings, () => (settings.fireflyBaseUrl = typedAddress), { accept: false })
    uiTimers.clearTimeout(acceptTimer)
    acceptTimer = uiTimers.setTimeout(acceptTyped, 400)
  }
)
const tokenInput = ref('')
/** Bumped on a save here, for a keychain that changes nothing the store can see. */
const tokenVersion = ref(0)
const fireflyToken = computed(() => {
  void tokenVersion.value
  void secrets().version.value
  return readFireflyToken()
})

const saveToken = () => {
  if (!tokenInput.value.trim()) return
  setFireflyToken(tokenInput.value)
  tokenInput.value = ''
  tokenVersion.value++
  let waited = false
  settings.editSettings(() => {
    waited = allowTypedKey(settings, FIREFLY_TOKEN_KEY_ID, settings.fireflyBaseUrl)
  })
  if (!waited) return
  void settings
    .saveSettings()
    .catch((err) => console.error('[Abele] Failed to save finance settings', err))
}

const forgetToken = () => {
  setFireflyToken('')
  tokenVersion.value++
}
</script>
