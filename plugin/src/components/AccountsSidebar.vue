<template>
  <SidebarPanel inset class="abele-accounts-sidebar">
    <!-- The pane's head as every list pane's; what it shows and in what order is a menu, as
         Obsidian's file list keeps its sort. -->
    <ListSectionHeader
      class-prefix="abele-accounts-sidebar"
      :text="t('screens.accounts.title')"
      :count="accountCount"
    >
      <template #lead
        ><DrawerViewSwitch icon="landmark" :name="t('screens.accounts.drawer')"
      /></template>
      <template #actions>
        <ObsidianIcon
          icon="sliders-horizontal"
          aria-haspopup="menu"
          :label="t('screens.accounts.options')"
          @click="optionsMenu"
        />
      </template>
    </ListSectionHeader>

    <!-- A group as a heading with its total at the end; an account as a row with its balance. -->
    <section
      v-for="group in groups"
      :key="group.type ?? 'all'"
      class="abele-accounts-sidebar__group"
    >
      <GroupHeading v-if="group.label" :label="group.label">
        <!-- Two currencies or more: one sum at today's rates, the exact sum of each currency in
             its tooltip; the rows under it keep their own. Side by side they ran over the name. -->
        <ApproxAmount
          v-if="group.converted"
          :amount="group.converted.amount"
          :currency="group.converted.currency"
          :currencies="group.converted.currencies"
          :missing="group.converted.missing"
          :exact="group.totals.map((t) => `${formatAmount(t.amount)} ${t.currency}`)"
        />
        <template v-else>
          <span v-for="t in group.totals" :key="t.currency"
            >{{ formatAmount(t.amount) }}
            <span class="abele-accounts-sidebar__currency">{{ t.currency }}</span></span
          >
        </template>
      </GroupHeading>
      <EntryRow
        v-for="row in group.rows"
        :key="row.path"
        class="abele-accounts-sidebar__row"
        role="link"
        tabindex="0"
        @click="openRow(row)"
        @keydown.enter.self="openRow(row)"
      >
        <span
          class="abele-accounts-sidebar__name"
          :class="{ 'abele-accounts-sidebar__name_excluded': row.excluded }"
          >{{ row.name }}</span
        >
        <template #codes>
          <span
            class="abele-accounts-sidebar__amount"
            :class="{ 'abele-accounts-sidebar__amount_negative': row.balance < 0 }"
            :aria-label="worthIn(row)"
            >{{ formatAmount(row.balance) }}
            <span class="abele-accounts-sidebar__currency">{{ row.currency }}</span></span
          >
        </template>
      </EntryRow>
    </section>

    <!-- No accounts at all is a whole empty pane that says how one comes to be; none matching
         the options is one quiet line. -->
    <EmptyState
      v-if="!groups.length && !accountsList?.accounts.size"
      icon="landmark"
      :title="t('screens.accounts.noneTitle')"
      :text="t('screens.accounts.noneText')"
    />
    <EmptyState v-else-if="!groups.length" :text="emptyText" />
  </SidebarPanel>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { uiTimers } from '@/helpers/viewDocument'
import DrawerViewSwitch from '@/components/obsidian/DrawerViewSwitch.vue'
import { computed, reactive, toRaw, toRef, unref } from 'vue'
import dayjs from 'dayjs'
import { GlobalStore } from '@/stores/GlobalStore'
import { AbeleConfig } from '@/services/AbeleConfig'
import type { AccountsList } from '@/entities/AccountsList'
import type { BalanceIndex } from '@/entities/BalanceIndex'
import type { AccountType } from '@/entities/Account'
import {
  ACCOUNT_TYPE_ORDER,
  accountRows,
  accountTypeLabel,
  groupAccountRows,
  normalizeAccountsList,
  type AccountGroup,
  type AccountRow,
  type AccountsListSettings,
  type AccountsSort,
} from '@/helpers/accountRows'
import { pausedWhileHidden } from '@/helpers/pausedWhileHidden'
import { formatAmount } from '@/helpers/moneyFormat'
import { wikilinkToPath } from '@/helpers/pathsHelpers'
import { openFile } from '@/helpers/vaultUtils'
import ObsidianIcon from './obsidian/Icon.vue'
import SidebarPanel from './obsidian/SidebarPanel.vue'
import ListSectionHeader from './obsidian/ListSectionHeader.vue'
import GroupHeading from './obsidian/GroupHeading.vue'
import EntryRow from './obsidian/EntryRow.vue'
import { Menu } from 'obsidian'
import EmptyState from './obsidian/EmptyState.vue'
import ApproxAmount from './finance/ApproxAmount.vue'
import { exchangeRates, ratesTable } from '@/finance/rates/exchangeRates'
import { convert } from '@/finance/rates/convert'

const props = withDefaults(
  defineProps<{
    /** Whether the panel can be seen; nothing recalculates while it cannot. */
    active?: boolean
  }>(),
  { active: true }
)

const ALL = '*'

const store = GlobalStore.getInstance()
const config = AbeleConfig.getInstance()

const options = reactive<AccountsListSettings>(normalizeAccountsList(config.accountsList))

const sortOptions = [
  { value: 'size', display: t('screens.accounts.size') },
  { value: 'balance', display: t('screens.accounts.balance') },
  { value: 'name', display: t('screens.accounts.name') },
]

let saveTimer: number | null = null
function update(change: Partial<AccountsListSettings>) {
  Object.assign(options, change)
  config.accountsList = normalizeAccountsList(toRaw(options))
  if (saveTimer !== null) uiTimers.clearTimeout(saveTimer)
  saveTimer = uiTimers.setTimeout(() => {
    saveTimer = null
    void config.saveSettings()
  }, 500)
}

function toggleType(type: AccountType) {
  const types = options.types.includes(type)
    ? options.types.filter((t) => t !== type)
    : [...options.types, type]
  update({ types })
}

const accountsList = computed(() => unref(store.accountsList) as AccountsList | null)

const currencyOptions = computed(() => {
  const currencies = new Set<string>()
  for (const account of accountsList.value?.accounts.values() ?? []) {
    if (account.currency) currencies.add(account.currency)
  }
  if (options.currency) currencies.add(options.currency)
  return [
    { value: ALL, display: t('screens.accounts.allCurrencies') },
    ...[...currencies].sort().map((c) => ({ value: c, display: c })),
  ]
})

const groups = pausedWhileHidden(toRef(props, 'active'), (): AccountGroup[] => {
  const al = accountsList.value
  const bi = toRaw(unref(store.balanceIndex)) as BalanceIndex | null
  if (!al || !bi) return []
  void bi.version.value

  const today = dayjs()
  const { app } = store
  const rows = accountRows(
    al.accounts,
    {
      balance: (path) => bi.getBalanceAtDate(path, today),
      currencies: (path) => bi.getCurrenciesForAccount(path),
      balanceIn: (path, currency) => bi.getBalanceAtDateByCurrency(path, today, currency),
      resolve: (wikilink) => {
        const linkPath = wikilinkToPath(wikilink)
        return linkPath
          ? (app.metadataCache.getFirstLinkpathDest(linkPath, '')?.path ?? null)
          : null
      },
    },
    { ...options, types: [...options.types] },
    ratesTable()
  )
  return groupAccountRows(rows, options.groupByType, {
    table: ratesTable(),
    display: exchangeRates.display,
  })
})

/** A balance in another currency than the one sums are shown in: what it is worth, on hover. */
const worthIn = (row: AccountRow) => {
  const to = exchangeRates.display
  if (!row.currency || row.currency === to) return undefined
  const value = convert(row.balance, row.currency, to, ratesTable())
  return value === null
    ? undefined
    : t('screens.accounts.worth', { amount: formatAmount(value), currency: to })
}

const accountCount = computed(() => groups.value.reduce((n, g) => n + g.rows.length, 0))

/** What the list shows and in what order, as Obsidian's own menus say it: ticks and headings. */
function optionsMenu(event: MouseEvent) {
  const menu = new Menu()
  const label = (title: string, section: string) =>
    menu.addItem((i) => i.setTitle(title).setIsLabel(true).setSection(section))
  const choice = (title: string, on: boolean, section: string, run: () => void) =>
    menu.addItem((i) => i.setTitle(title).setChecked(on).setSection(section).onClick(run))

  label(t('screens.accounts.order'), 'order')
  for (const o of sortOptions)
    choice(o.display, options.sort === o.value, 'order', () =>
      update({ sort: o.value as AccountsSort })
    )
  if (currencyOptions.value.length > 2) {
    label(t('screens.accounts.currency'), 'currency')
    for (const c of currencyOptions.value)
      choice(c.display, (options.currency || ALL) === c.value, 'currency', () =>
        update({ currency: c.value === ALL ? '' : c.value })
      )
  }
  label(t('screens.accounts.show'), 'show')
  for (const type of ACCOUNT_TYPE_ORDER)
    choice(accountTypeLabel(type), options.types.includes(type), 'show', () => toggleType(type))
  choice(t('screens.accounts.empty'), !options.hideZero, 'show', () =>
    update({ hideZero: !options.hideZero })
  )
  choice(t('screens.accounts.excluded'), options.showExcluded, 'show', () =>
    update({ showExcluded: !options.showExcluded })
  )
  choice(t('screens.accounts.groupByType'), options.groupByType, 'group', () =>
    update({ groupByType: !options.groupByType })
  )
  menu.showAtMouseEvent(event)
}

function openRow(row: AccountRow) {
  void openFile(row.path)
}

const emptyText = computed(() =>
  accountsList.value?.accounts.size ? t('screens.accounts.noMatch') : t('screens.accounts.noneLine')
)
</script>

<style lang="scss">
.abele-accounts-sidebar__group {
  display: flex;
  flex-direction: column;
  gap: var(--size-2-1);

  & + & {
    margin-top: var(--size-4-4);
  }
}

// On a phone a row is a finger's height, the kit's touch floor, its words in the middle of it.
body.is-phone .abele-accounts-sidebar__row {
  min-height: var(--abele-touch-min);
  align-items: center;
}

.abele-accounts-sidebar__amount {
  color: var(--text-normal);
  font-size: var(--font-ui-small);
  font-variant-numeric: tabular-nums;
}

.abele-accounts-sidebar__amount_negative {
  color: var(--text-error);
}

.abele-accounts-sidebar__currency {
  color: var(--text-faint);
  font-size: var(--font-ui-smaller);
  font-weight: var(--font-normal);
}

.abele-accounts-sidebar__name_excluded {
  color: var(--text-muted);
}
</style>
