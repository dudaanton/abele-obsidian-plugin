<template>
  <div v-if="header.type === 'account'" class="abele-header-view abele-header-view--column">
    <div v-for="b in accountBalances" :key="b.currency" class="abele-header-view__balance">
      {{ b.formatted }}
      <span class="abele-header-view__currency">{{ b.currency }}</span>
    </div>
    <!-- Several currencies: one more line with all of them at today's rates, never instead of
         the exact ones above. -->
    <div v-if="accountApprox" class="abele-header-view__balance abele-header-view__approx">
      <ApproxAmount v-bind="accountApprox" />
    </div>
  </div>
  <div v-else-if="header.type === 'transaction'" class="abele-header-view abele-glyph-row">
    <Icon icon="copy-plus" :text-right="t('screens.header.addNext')" @click="addNextTransaction" />
  </div>
  <NavigationPager v-else-if="header.journal">
    <template #previous>
      <Icon
        icon="chevron-first"
        :disabled="doesPrevJournalNoteExist"
        @click="goToPrevJournalNote"
      />
      <Icon v-if="doesPrevJournalNoteExist" icon="chevron-left" @click="goToPrevJournalNote" />
      <Icon
        v-else
        icon="square-chevron-left"
        :disabled="!closestPrevJournalNote"
        @click="goToClosestPrevJournalNote"
      />
    </template>
    <Icon
      ref="switchJournalButton"
      :text-right="journalNameWithCounter"
      :disabled="availableJournalsForDate.length < 2"
      icon="notebook-pen"
      @click="handleJournalButtonClick"
    />

    <template #next>
      <Icon v-if="doesNextJournalNoteExist" icon="chevron-right" @click="goToNextJournalNote" />
      <Icon
        v-else
        icon="square-chevron-right"
        :disabled="!closestNextJournalNote"
        @click="goToClosestNextJournalNote"
      />
      <Icon icon="chevron-last" :disabled="doesNextJournalNoteExist" @click="goToNextJournalNote" />
    </template>
  </NavigationPager>
  <!-- The note's own buttons and its timer are one row of actions, not a row each. -->
  <div v-if="scriptButtons.length || showTimerButton" class="abele-header-view abele-glyph-row">
    <Icon
      v-for="button in scriptButtons"
      :key="button.id"
      :icon="button.icon || 'play'"
      :text-right="button.iconOnly ? undefined : button.name"
      :tooltip="
        button.iconOnly ? button.name : t('screens.header.run', { name: button.scriptName })
      "
      @click="runButton(button)"
    />
    <Icon
      v-if="showTimerButton"
      :icon="isTimerActiveForNote ? 'timer-off' : 'timer'"
      :text-right="isTimerActiveForNote ? timerElapsedText : undefined"
      :label="isTimerActiveForNote ? t('area.stopTimer') : t('area.startTimerForThisNote')"
      @click="toggleTimer"
    />
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import ApproxAmount from './finance/ApproxAmount.vue'
import { computedSum } from '@/helpers/accountRows'
import { sumConverted } from '@/finance/rates/convert'
import { exchangeRates, ratesTable } from '@/finance/rates/exchangeRates'
import { Header } from '@/entities/Header'
import Icon from './obsidian/Icon.vue'
import NavigationPager from './NavigationPager.vue'
import { computed, onMounted, ref } from 'vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { Choice, useMenu } from '@/composables/useMenu'
import { useTimerButton } from '@/composables/useTimerButton'
import { createTransaction } from '@/commands/createTransaction'
import { getFrontmatterFromCache } from '@/helpers/notesUtils'
import { useScriptButtons } from '@/composables/useScriptButtons'
import { GlobalStore } from '@/stores/GlobalStore'
import { BalanceIndex } from '@/entities/BalanceIndex'
import { AccountsList } from '@/entities/AccountsList'
import dayjs from 'dayjs'
import { toRaw, unref } from 'vue'
import { parseDateOrNull } from '@/helpers/datesHelper'
import { wikilinkToPath } from '@/helpers/pathsHelpers'
import { formatAmount } from '@/helpers/moneyFormat'

const props = defineProps<{
  header: Header
}>()

const store = GlobalStore.getInstance()

const accountBalances = computed(() => {
  const bi = toRaw(unref(store.balanceIndex)) as BalanceIndex | null
  const al = unref(store.accountsList) as AccountsList | null
  if (!bi || !al) return []
  bi.version.value

  const account = al.accounts.get(props.header.filePath)
  if (!account) return []

  const fmt = formatAmount

  if (account.accountType === 'computed' && account.sourceAccounts.length) {
    // Sources in another currency are converted at today's rates, never added as if they were
    // the same money; one with no rate is left out.
    const sum = computedSum(
      computedParts(account.sourceAccounts),
      account.currency ?? '',
      ratesTable()
    )
    return [{ currency: sum.currency, formatted: fmt(sum.amount) }]
  }

  if (account.currency) {
    const balance = bi.getBalanceAtDate(props.header.filePath, dayjs())
    return [{ currency: account.currency, formatted: fmt(balance) }]
  }

  const available = bi.getCurrenciesForAccount(props.header.filePath)
  const pinned = AbeleConfig.getInstance()
    .pinnedCurrencies.split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean)

  const ordered = pinned.filter((c) => available.includes(c))
  for (const c of available) {
    if (!ordered.includes(c)) ordered.push(c)
  }

  return ordered.map((cur) => ({
    currency: cur,
    formatted: fmt(bi.getBalanceAtDateByCurrency(props.header.filePath, dayjs(), cur)),
  }))
})

/** A computed account's sources with their balances today, each in its own currency. */
function computedParts(sourceAccounts: string[]) {
  const bi = toRaw(unref(store.balanceIndex)) as BalanceIndex
  const al = unref(store.accountsList) as AccountsList
  const parts: Array<{ amount: number; currency: string }> = []
  for (const wikilink of sourceAccounts) {
    const linkPath = wikilinkToPath(wikilink)
    if (!linkPath) continue
    const file = store.app.metadataCache.getFirstLinkpathDest(linkPath, '')
    if (file)
      parts.push({
        amount: bi.getBalanceAtDate(file.path, dayjs()),
        currency: al.accounts.get(file.path)?.currency ?? '',
      })
  }
  return parts
}

/**
 * The account's money in several currencies as one sum at today's rates: a category that has
 * moved money in two currencies or more, or a computed account whose sources had to be converted.
 */
const accountApprox = computed(() => {
  const table = ratesTable()
  const bi = toRaw(unref(store.balanceIndex)) as BalanceIndex | null
  const al = unref(store.accountsList) as AccountsList | null
  if (!table || !bi || !al) return null
  bi.version.value
  const account = al.accounts.get(props.header.filePath)
  if (!account) return null

  const display = exchangeRates.display
  if (account.accountType === 'computed') {
    if (!account.sourceAccounts.length) return null
    const parts = computedParts(account.sourceAccounts)
    const sum = computedSum(parts, account.currency ?? '', table)
    if (!sum.converted && !sum.missing.length) return null
    const codes = [...new Set(parts.map((p) => p.currency.toUpperCase()).filter(Boolean))]
    return {
      amount: Math.round(sum.amount * 100) / 100,
      currency: sum.currency,
      currencies: codes.filter((c) => !sum.missing.includes(c)),
      missing: sum.missing,
      exact: parts.map((p) => `${formatAmount(p.amount)} ${p.currency}`),
    }
  }
  if (account.currency) return null

  const lines = accountBalances.value
  if (lines.length < 2) return null
  const items = lines.map((l) => ({
    currency: l.currency,
    amount: bi.getBalanceAtDateByCurrency(props.header.filePath, dayjs(), l.currency),
  }))
  const sum = sumConverted(items, display, table)
  return {
    amount: sum.total,
    currency: display,
    currencies: sum.currencies,
    missing: sum.missing,
  }
})

/**
 * Buttons configured for this note — by its type, its folder, or for every note.
 *
 * `header.type` is read from frontmatter when the header loads, and the header reloads when
 * the file changes — so a note that gains or loses its `type` gains or loses these with it.
 */
const { scriptButtons, runButton } = useScriptButtons(
  computed(() => props.header.filePath),
  computed(() => props.header.type)
)

const addNextTransaction = async () => {
  const fm = getFrontmatterFromCache(props.header.filePath)
  if (!fm) return

  createTransaction({
    date: parseDateOrNull(fm.date) || dayjs(),
    from: fm.from || undefined,
    to: fm.to || undefined,
    amount: undefined,
    currency: fm.currency || undefined,
    foreignCurrency: fm.foreignCurrency || undefined,
    category: fm.category || undefined,
    groups: Array.isArray(fm.groups) ? fm.groups : undefined,
  })
}

const prevJournalDate = computed(() => {
  const { journal, journalDate } = props.header
  if (!journal) return

  return journal.getPrevDate(journalDate)
})

const nextJournalDate = computed(() => {
  const { journal, journalDate } = props.header
  if (!journal) return

  return journal.getNextDate(journalDate)
})

const doesPrevJournalNoteExist = computed(() => {
  const { journal } = props.header
  const date = prevJournalDate.value
  if (!date || !journal) return

  return journal.isJournalNoteCreated(date)
})

const doesNextJournalNoteExist = computed(() => {
  const { journal } = props.header
  const date = nextJournalDate.value
  if (!date || !journal) return

  return journal.isJournalNoteCreated(date)
})

const goToPrevJournalNote = () => {
  const { journal } = props.header
  const date = prevJournalDate.value
  if (!date || !journal) return

  journal.createJournalNote(date)
}

const goToNextJournalNote = () => {
  const { journal } = props.header
  const date = nextJournalDate.value
  if (!date || !journal) return

  journal.createJournalNote(date)
}

const closestPrevJournalNote = computed(() => {
  const { journal } = props.header
  const date = prevJournalDate.value
  if (!date || !journal) return

  return journal.findClosestPrevNote(date)
})

const closestNextJournalNote = computed(() => {
  const { journal } = props.header
  const date = nextJournalDate.value
  if (!date || !journal) return

  return journal.findClosestNextNote(date)
})

const goToClosestPrevJournalNote = () => {
  const { journal } = props.header
  const date = closestPrevJournalNote.value
  if (!date || !journal) return

  journal.createJournalNote(date)
}

const goToClosestNextJournalNote = () => {
  const { journal } = props.header
  const date = closestNextJournalNote.value
  if (!date || !journal) return

  journal.createJournalNote(date)
}

const availableJournalsForDate = computed(() => {
  const { journalDate } = props.header
  if (!journalDate) return []

  return AbeleConfig.getInstance().journals.filter((j) => {
    if (j.isJournalDate(journalDate)) return j
  })
})

const createdJournalsCount = computed(() => {
  const { journalDate } = props.header
  if (!journalDate) return 0

  return availableJournalsForDate.value.filter((j) => j.isJournalNoteCreated(journalDate)).length
})

const journalNameWithCounter = computed(() => {
  const { journal } = props.header
  if (!journal) return ''

  const total = availableJournalsForDate.value.length
  if (total < 2) return journal.name

  return `${journal.name} (${createdJournalsCount.value}/${total})`
})

const switchJournalButton = ref<InstanceType<typeof Icon> | null>(null)

const journalMenuChoices = computed<Choice[]>(() => {
  const { journalDate } = props.header
  return availableJournalsForDate.value.map((j) => {
    const isCreated = journalDate && j.isJournalNoteCreated(journalDate)
    return {
      title: isCreated ? `• ${j.name}` : j.name,
      event: j.id,
    }
  })
})

const handleMenuSelect = (event: string) => {
  const { journalDate } = props.header
  if (!journalDate) return

  const journal = AbeleConfig.getInstance().journals.find((j) => j.id === event)
  if (!journal) return

  journal.createJournalNote(journalDate)
}

const handleJournalButtonClick = () => {
  const { journal, journalDate } = props.header
  if (!journal || !journalDate) return

  if (availableJournalsForDate.value.length === 2) {
    const otherJournal = availableJournalsForDate.value.find((j) => j.id !== journal.id)
    if (otherJournal) {
      otherJournal.createJournalNote(journalDate)
      return
    }
  }

  journalMenu.open()
}

const journalMenu = useMenu(switchJournalButton, journalMenuChoices, handleMenuSelect)

// --- Timer ---

const headerFilePath = computed(() => props.header.filePath)
const headerType = computed(() => props.header.type)
const { showTimerButton, isTimerActiveForNote, timerElapsedText, toggleTimer } = useTimerButton(
  headerFilePath,
  headerType
)

onMounted(() => {
  props.header.load()
})
</script>

<style lang="scss">
.abele-header-view {
  display: flex;
  align-items: flex-start;
  gap: var(--size-4-2);
  margin-bottom: var(--p-spacing);
  padding-bottom: var(--size-4-2);
  flex-wrap: nowrap;

  p {
    margin: 0;
  }
}

.abele-header-view__balance {
  font-size: var(--font-ui-large);
  font-weight: var(--font-semibold);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.abele-header-view__currency {
  color: var(--text-faint);
  font-size: var(--font-ui-smaller);
  font-weight: normal;
}

.abele-header-view--column {
  flex-direction: column;
}

/**
 * Only the journal row is a spread: it is three groups — back, the journal's name, forward —
 * that belong at the left edge, the middle and the right edge. Every other row is a run of
 * buttons, and pushing those apart across the width of a note leaves each one somewhere
 * different depending on how many there are.
 */
.abele-header-view--spread {
  justify-content: space-between;
}

.abele-header-view__icons-set {
  display: flex;
  align-items: flex-start;
  gap: var(--size-4-2);
}

.abele-header-view__content {
  flex: 1;
  overflow-wrap: break-word;
  padding-top: 1px;
}

.abele-header-view__indicator {
  width: 3px;
  background-color: var(--background-modifier-error);
  border-radius: 2px;
  height: 100%;
}
</style>
