<template>
  <div v-if="footer.loaded" class="abele-footer-view">
    <TodoList v-if="todoTasks.length" :tasks="todoTasks" :owner="footer.filePath" />
    <Timeline
      v-if="timelineTasks.length || dayEvents.size"
      :tasks="timelineTasks"
      :events="dayEvents"
      :title="t('screens.footer.calendarTasks')"
    />
    <AccountBalanceChart
      v-if="footer.type === 'account'"
      :account-path="footer.filePath"
      @period-change="onPeriodChange"
    />
    <TransactionsListView
      v-if="transactions.length"
      :transactions="transactions"
      :date="footer.noteRelations.journalDate"
      :account-path="footer.type === 'account' ? footer.filePath : null"
    />
    <TimeEntryListView v-if="timeEntries.length" :time-entries="timeEntries" />
    <NotesList v-if="notes.length" :notes="notes" />
    <LogsList v-if="logs.length" :logs="logs" />
    <ChatsList v-if="chats.length" :chats="chats" />
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { computed, onMounted, provide, ref } from 'vue'
import { Footer } from '@/entities/Footer'
import dayjs from 'dayjs'
import Timeline from './Timeline.vue'
import TodoList from './TodoList.vue'
import AccountBalanceChart from './AccountBalanceChart.vue'
import TransactionsListView from './TransactionsList.vue'
import TimeEntryListView from './TimeEntryListView.vue'
import NotesList from './NotesList.vue'
import LogsList from './LogsList.vue'
import ChatsList from './ChatsList.vue'
import { useChatLinks } from '@/composables/useChatLinks'
import { useCalendarDays } from '@/composables/useCalendarDays'
import { DATE_FORMAT } from '@/constants/dates'
import { CARD_FOLDS, provideFooterFold } from '@/composables/useFooterFold'
import type { FooterSection } from '@/helpers/footerFolds'

const props = defineProps<{
  footer: Footer
  canvasCard?: boolean
}>()

// Each list below folds to its heading, remembered for this note: a long one would otherwise
// keep every list under it out of reach, growing a page each time the scroll reaches its end.
// A getter, for the same reason as the chats below: a rename rewrites the path in place.
provideFooterFold(() => props.footer.filePath)

const tasks = computed(() => {
  // Its place is worked out once for each, not again in every comparison.
  return Array.from(props.footer.noteRelations.tasks.values(), (task) => ({
    task,
    at: task.getSortTimestamp(),
  }))
    .sort((a, b) => b.at - a.at)
    .map(({ task }) => task)
})

const todoTasks = computed(() => tasks.value.filter((t) => !t.taskNotFound && !t.dates.length))
const timelineTasks = computed(() => tasks.value.filter((t) => !t.taskNotFound && t.dates.length))

/** A daily note shows that day's events from the external calendars beside its tasks. */
const noteDay = computed(() => {
  const relations = props.footer.noteRelations
  if (relations.journal?.recurrence !== 'daily' || !relations.journalDate) return null
  return relations.journalDate.format(DATE_FORMAT)
})
const dayEvents = useCalendarDays((day) => day === noteDay.value)

const chartPeriodStart = ref<dayjs.Dayjs | null>(null)
const chartPeriodEnd = ref<dayjs.Dayjs | null>(null)

const onPeriodChange = (start: dayjs.Dayjs, end: dayjs.Dayjs) => {
  chartPeriodStart.value = start
  chartPeriodEnd.value = end
}

const transactions = computed(() => {
  let txs = Array.from(props.footer.noteRelations.transactions.values()).filter(
    (t) => !t.transactionNotFound
  )
  if (props.footer.type === 'account' && chartPeriodStart.value && chartPeriodEnd.value) {
    const start = chartPeriodStart.value
    const end = chartPeriodEnd.value
    txs = txs.filter((t) => {
      if (!t.date) return false
      return !t.date.isBefore(start, 'day') && !t.date.isAfter(end, 'day')
    })
  }
  return txs
})

const timeEntries = computed(() => {
  return Array.from(props.footer.noteRelations.timeEntries.values()).filter((e) => !e.entryNotFound)
})

const notes = computed(() => {
  const selfPath = props.footer.filePath
  return Array.from(props.footer.noteRelations.notes.values()).filter(
    (n) => n.filePath !== selfPath
  )
})
const logs = computed(() => {
  return Array.from(props.footer.noteRelations.logs.values()).sort(
    (a, b) => b.getLogDateOrToday().unix() - a.getLogDateOrToday().unix()
  )
})

// A getter, not `props.footer.filePath` read once: the entity's own `FileWatcher` rewrites
// that field in place on a rename, and the list has to follow the note.
const chats = useChatLinks(() => props.footer.filePath)

// Card defaults are local to this mounted footer; reading a card never folds the note's tab.
if (props.canvasCard) {
  provide(CARD_FOLDS, () => {
    const lists: FooterSection[] = []
    if (todoTasks.value.length) lists.push('tasks')
    if (timelineTasks.value.length || dayEvents.value.size) lists.push('calendar')
    if (transactions.value.length) lists.push('transactions')
    if (timeEntries.value.length) lists.push('time')
    if (notes.value.length) lists.push('backlinks')
    if (logs.value.length) lists.push('logs')
    if (chats.value.length) lists.push('chats')
    return lists.slice(1)
  })
}

onMounted(() => {
  void props.footer.load()
})
</script>

<style lang="scss">
.abele-footer-view {
  margin-bottom: var(--p-spacing);
  margin-top: var(--p-spacing);
  display: flex;
  flex-direction: column;
  gap: calc(var(--p-spacing) * 1.5);

  p {
    margin: 0;
  }

  // A folded list is its header row alone; the gap under the header belongs to the entries.
  [class$='__header']:has(> .abele-fold-heading.is-collapsed),
  [class$='__header']:has(> [class$='__header-left'] > .abele-fold-heading.is-collapsed) {
    margin-bottom: 0;
  }
}
</style>
